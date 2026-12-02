import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { logger } from '../utils/logger'
import {
  normalizeProvider,
  providerBaseUrl,
  providerDefaultVoice,
  providerMaxChars,
  providerModel,
  providerVoices,
} from './voices'
import type { ChannelInput, ChannelProvider, PublicChannel, StoredChannel } from './types'

const DATA_DIR = path.join(__dirname, '..', '..', 'data')
const STORE_FILE = path.join(DATA_DIR, 'channels.json')
const KEY_FILE = path.join(DATA_DIR, 'channels.key')

/** Reserved key of the built-in Google Cloud TTS channel (created on first save). */
export const GOOGLE_CHANNEL_KEY = 'google'

// ---------------------------------------------------------------------------------------
// Key material: CHANNELS_SECRET from the environment is the intended source. API keys are
// stored AES-256-GCM encrypted; only masked state is exposed to clients. A locally generated
// channels.key is a dev fallback only, and data encrypted with it is migrated automatically
// once CHANNELS_SECRET is configured.
// ---------------------------------------------------------------------------------------

function deriveSecret(value: string): Buffer {
  return crypto.createHash('sha256').update(value).digest()
}

let envSecret: Buffer | null | undefined
function envKey(): Buffer | null {
  if (envSecret !== undefined) return envSecret
  const raw = (process.env.CHANNELS_SECRET || '').trim()
  envSecret = raw ? deriveSecret(raw) : null
  return envSecret
}

let fileSecret: Buffer | null | undefined
function fileKey(): Buffer | null {
  if (fileSecret !== undefined) return fileSecret
  try {
    const existing = fs.readFileSync(KEY_FILE)
    fileSecret = existing.length === 32 ? existing : null
  } catch {
    fileSecret = null
  }
  return fileSecret
}

function generateFileKey(): Buffer {
  fs.mkdirSync(DATA_DIR, { recursive: true })
  const generated = crypto.randomBytes(32)
  fs.writeFileSync(KEY_FILE, generated, { mode: 0o600 })
  fileSecret = generated
  return generated
}

let warnedFallback = false
function activeSecret(): Buffer {
  const env = envKey()
  if (env) return env
  if (!warnedFallback) {
    warnedFallback = true
    logger.warn('CHANNELS_SECRET 未配置，渠道 API Key 暂时使用本地 channels.key 加密；建议在环境变量中配置')
  }
  return fileKey() ?? generateFileKey()
}

function encryptWith(secret: Buffer, plain: string): string {
  const iv = crypto.randomBytes(12)
  const cipher = crypto.createCipheriv('aes-256-gcm', secret, iv)
  const data = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()])
  const tag = cipher.getAuthTag()
  return `${iv.toString('base64')}.${tag.toString('base64')}.${data.toString('base64')}`
}

function tryDecryptWith(secret: Buffer, payload: string): string | null {
  const [ivB64, tagB64, dataB64] = payload.split('.')
  if (!ivB64 || !tagB64 || !dataB64) return null
  try {
    const decipher = crypto.createDecipheriv('aes-256-gcm', secret, Buffer.from(ivB64, 'base64'))
    decipher.setAuthTag(Buffer.from(tagB64, 'base64'))
    return Buffer.concat([
      decipher.update(Buffer.from(dataB64, 'base64')),
      decipher.final(),
    ]).toString('utf8')
  } catch {
    return null
  }
}

function encrypt(plain: string): string {
  return encryptWith(activeSecret(), plain)
}

function decrypt(payload: string): string {
  const plain = tryDecryptWith(activeSecret(), payload)
  if (plain === null) throw new Error('渠道密钥数据损坏')
  return plain
}

// ---------------------------------------------------------------------------------------
// Store
// ---------------------------------------------------------------------------------------

let cache: StoredChannel[] | null = null

/** Re-encrypt API keys saved with the legacy channels.key once CHANNELS_SECRET is configured. */
function migrateLegacyKeys(channels: StoredChannel[]): void {
  const env = envKey()
  const legacy = fileKey()
  if (!env || !legacy) return
  let migrated = 0
  let undecryptable = false
  for (const channel of channels) {
    if (tryDecryptWith(env, channel.apiKeyEnc) !== null) continue
    const plain = tryDecryptWith(legacy, channel.apiKeyEnc)
    if (plain === null) {
      undecryptable = true
      continue
    }
    channel.apiKeyEnc = encryptWith(env, plain)
    migrated += 1
  }
  if (!migrated) return
  persist()
  logger.info(`Channels: ${migrated} API key(s) re-encrypted with CHANNELS_SECRET`)
  if (!undecryptable) {
    fs.rmSync(KEY_FILE, { force: true })
    fileSecret = null
    logger.info('Channels: legacy channels.key removed (CHANNELS_SECRET is now the key source)')
  }
}

function load(): StoredChannel[] {
  if (cache) return cache
  try {
    const raw = fs.readFileSync(STORE_FILE, 'utf8')
    const parsed = JSON.parse(raw)
    cache = Array.isArray(parsed) ? (parsed as StoredChannel[]) : []
  } catch {
    cache = []
  }
  migrateLegacyKeys(cache)
  return cache
}

function persist(): void {
  fs.mkdirSync(DATA_DIR, { recursive: true })
  fs.writeFileSync(STORE_FILE, JSON.stringify(cache ?? [], null, 2), { mode: 0o600 })
}

function normalizeBaseUrl(raw: string | undefined, fallback: string): string {
  const value = (raw || '').trim() || fallback
  let url: URL
  try {
    url = new URL(value)
  } catch {
    throw new Error('API Base URL 无效')
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error('API Base URL 只支持 http/https')
  }
  if (url.username || url.password) {
    throw new Error('API Base URL 不能包含用户名或密码')
  }
  return value.replace(/\/+$/, '')
}

function normalizeVoice(provider: ChannelProvider, voice: string | undefined): string {
  const voices = providerVoices(provider)
  const found = voices.find((item) => item.id === voice)
  return found ? found.id : providerDefaultVoice(provider)
}

function normalizeName(raw: string | undefined, provider: ChannelProvider): string {
  const name = (raw || '').trim().slice(0, 40)
  if (name) return name
  if (provider === 'mimo') return '小米 MiMo'
  if (provider === 'google') return 'Google Cloud TTS'
  return 'OpenAI TTS'
}

function newKey(): string {
  return `c_${crypto.randomBytes(4).toString('hex')}`
}

export function listStoredChannels(): StoredChannel[] {
  return [...load()]
}

export function getStoredChannel(key: string): StoredChannel | undefined {
  return load().find((channel) => channel.key === key)
}

export function toPublicChannel(channel: StoredChannel): PublicChannel {
  return {
    key: channel.key,
    name: channel.name,
    provider: channel.provider,
    baseUrl: channel.baseUrl,
    model: channel.model,
    defaultVoice: channel.defaultVoice,
    instruction: channel.instruction,
    supportsNovel: channel.supportsNovel,
    enabled: channel.enabled,
    voices: providerVoices(channel.provider),
    maxChars: providerMaxChars(channel.provider),
  }
}

export function resolveChannelApiKey(channel: StoredChannel): string {
  return decrypt(channel.apiKeyEnc)
}

function buildChannel(key: string, provider: ChannelProvider, input: ChannelInput): StoredChannel {
  const apiKey = (input.apiKey || '').trim()
  if (!apiKey) throw new Error('请填写 API Key')
  const now = new Date().toISOString()
  return {
    key,
    name: normalizeName(input.name, provider),
    provider,
    baseUrl: normalizeBaseUrl(input.baseUrl, providerBaseUrl(provider)),
    model: (input.model || '').trim() || providerModel(provider),
    defaultVoice: normalizeVoice(provider, input.defaultVoice),
    instruction: (input.instruction || '').trim(),
    supportsNovel: input.supportsNovel !== false,
    enabled: input.enabled !== false,
    apiKeyEnc: encrypt(apiKey),
    createdAt: now,
    updatedAt: now,
  }
}

export function createChannel(input: ChannelInput): StoredChannel {
  const provider = normalizeProvider(input.provider)
  if (!provider) throw new Error('不支持的渠道类型')
  const channel = buildChannel(newKey(), provider, input)
  const channels = load()
  channels.push(channel)
  persist()
  logger.info(`Channel created: ${channel.key} (${channel.provider})`)
  return channel
}

/** Built-in Google channel: update in place if configured, create at the reserved key otherwise. */
export function saveBuiltinGoogle(input: ChannelInput): StoredChannel {
  if (getStoredChannel(GOOGLE_CHANNEL_KEY)) {
    return updateChannel(GOOGLE_CHANNEL_KEY, { ...input, provider: 'google' })
  }
  const channel = buildChannel(GOOGLE_CHANNEL_KEY, 'google', input)
  const channels = load()
  channels.push(channel)
  persist()
  logger.info(`Builtin channel created: ${GOOGLE_CHANNEL_KEY}`)
  return channel
}

export function updateChannel(key: string, input: ChannelInput): StoredChannel {
  const channels = load()
  const index = channels.findIndex((channel) => channel.key === key)
  if (index < 0) throw new Error('渠道不存在')
  const current = channels[index]
  const provider = normalizeProvider(input.provider) || current.provider
  const apiKey = (input.apiKey || '').trim()
  const next: StoredChannel = {
    ...current,
    name: input.name === undefined ? current.name : normalizeName(input.name, provider),
    provider,
    baseUrl:
      input.baseUrl === undefined
        ? current.baseUrl
        : normalizeBaseUrl(input.baseUrl, providerBaseUrl(provider)),
    model:
      input.model === undefined
        ? current.model
        : (input.model || '').trim() || providerModel(provider),
    defaultVoice:
      input.defaultVoice === undefined
        ? normalizeVoice(provider, current.defaultVoice)
        : normalizeVoice(provider, input.defaultVoice),
    instruction: input.instruction === undefined ? current.instruction : input.instruction.trim(),
    supportsNovel:
      input.supportsNovel === undefined ? current.supportsNovel : input.supportsNovel !== false,
    enabled: input.enabled === undefined ? current.enabled : input.enabled !== false,
    apiKeyEnc: apiKey ? encrypt(apiKey) : current.apiKeyEnc,
    updatedAt: new Date().toISOString(),
  }
  channels[index] = next
  persist()
  return next
}

export function deleteChannel(key: string): boolean {
  const channels = load()
  const index = channels.findIndex((channel) => channel.key === key)
  if (index < 0) return false
  channels.splice(index, 1)
  persist()
  return true
}
