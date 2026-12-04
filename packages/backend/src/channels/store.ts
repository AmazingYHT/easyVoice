import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { logger } from '../utils/logger'
import {
  normalizeProvider,
  normalizeVoiceId,
  providerBaseUrl,
  providerMaxChars,
  providerModel,
  providerVoices,
} from './voices'
import type { ChannelInput, ChannelProvider, PublicChannel, StoredChannel } from './types'

const DATA_DIR = path.join(__dirname, '..', '..', 'data')
const STORE_FILE = path.join(DATA_DIR, 'channels.json')
const KEY_FILE = path.join(DATA_DIR, 'channels.key')
const VOICE_REF_DIR = path.join(DATA_DIR, 'voice-refs')

const REF_MIME_EXT: Record<string, string> = {
  'audio/mpeg': 'mp3',
  'audio/mp3': 'mp3',
  'audio/wav': 'wav',
  'audio/wave': 'wav',
  'audio/x-wav': 'wav',
  'audio/mp4': 'm4a',
  'audio/x-m4a': 'm4a',
  'audio/m4a': 'm4a',
  'audio/ogg': 'ogg',
  'audio/flac': 'flac',
  'audio/x-flac': 'flac',
  'audio/aac': 'aac',
}
const REF_MAX_BYTES = 10 * 1024 * 1024

/** Reserved key of the built-in Google Cloud TTS channel (created on first save). */
export const GOOGLE_CHANNEL_KEY = 'google'
/** Reserved key of the built-in MiMo TTS channel (migrated from a custom channel if present). */
export const MIMO_CHANNEL_KEY = 'mimo'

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

/** Reusable secret encryption for sibling stores (e.g. the saved AI config). */
export function encryptSecret(plain: string): string {
  return encrypt(plain)
}

export function tryDecryptSecret(payload: string): string | null {
  return tryDecryptWith(activeSecret(), payload)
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
  return normalizeVoiceId(provider, voice)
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

function removeReferenceAudio(filename?: string): void {
  if (!filename) return
  fs.rmSync(path.join(VOICE_REF_DIR, path.basename(filename)), { force: true })
}

function decodeAudioBase64(base64: string): Buffer {
  const raw = base64.trim()
  if (!raw || !/^[A-Za-z0-9+/=\r\n]+$/.test(raw)) throw new Error('参考音频数据无效')
  const buffer = Buffer.from(raw, 'base64')
  if (!buffer.length) throw new Error('参考音频数据无效')
  if (buffer.length > REF_MAX_BYTES) throw new Error('参考音频不能超过 10 MB')
  return buffer
}

function voiceFileName(
  key: string,
  suffix: string,
  mimeType?: string
): { filename: string; mime: string } {
  const mime = (mimeType || 'audio/mpeg').toLowerCase()
  const ext = REF_MIME_EXT[mime]
  if (!ext) throw new Error('不支持的参考音频格式')
  return { filename: `${key}${suffix}.${ext}`, mime }
}

function writeVoiceFile(filename: string, buffer: Buffer): void {
  fs.mkdirSync(VOICE_REF_DIR, { recursive: true })
  fs.writeFileSync(path.join(VOICE_REF_DIR, path.basename(filename)), buffer, { mode: 0o600 })
}

function readVoiceFile(
  filename?: string,
  mimeType?: string
): { base64: string; mimeType: string } | null {
  if (!filename) return null
  try {
    const buffer = fs.readFileSync(path.join(VOICE_REF_DIR, path.basename(filename)))
    if (!buffer.length) return null
    return { base64: buffer.toString('base64'), mimeType: mimeType || 'audio/mpeg' }
  } catch {
    return null
  }
}

function saveReferenceAudio(channel: StoredChannel, base64: string, mimeType?: string): void {
  const buffer = decodeAudioBase64(base64)
  const { filename, mime } = voiceFileName(channel.key, '', mimeType)
  if (channel.referenceAudioFile && channel.referenceAudioFile !== filename) {
    removeReferenceAudio(channel.referenceAudioFile)
  }
  writeVoiceFile(filename, buffer)
  channel.referenceAudioFile = filename
  channel.referenceMimeType = mime
}

function saveDesignedAudioFile(channel: StoredChannel, base64: string, mimeType?: string): void {
  const buffer = decodeAudioBase64(base64)
  const { filename, mime } = voiceFileName(channel.key, '.design', mimeType)
  if (channel.designAudioFile && channel.designAudioFile !== filename) {
    removeReferenceAudio(channel.designAudioFile)
  }
  writeVoiceFile(filename, buffer)
  channel.designAudioFile = filename
  channel.designMimeType = mime
}

/** Read the stored clone reference audio (MiMo only), if any. */
export function readReferenceAudio(
  channel: StoredChannel
): { base64: string; mimeType: string } | null {
  return readVoiceFile(channel.referenceAudioFile, channel.referenceMimeType)
}

/** Read the saved design sample (MiMo design mode), if any. */
export function readDesignedVoice(
  channel: StoredChannel
): { base64: string; mimeType: string } | null {
  return readVoiceFile(channel.designAudioFile, channel.designMimeType)
}

/** Persist a freshly designed voice sample so later runs reuse the same voice. */
export function saveDesignedVoice(
  channel: StoredChannel,
  base64: string,
  mimeType?: string
): void {
  saveDesignedAudioFile(channel, base64, mimeType)
  persist()
}

/** Apply MiMo voice/clone/design settings from a save request. */
function applyVoiceConfig(channel: StoredChannel, input: ChannelInput): StoredChannel {
  if (channel.provider !== 'mimo') {
    removeReferenceAudio(channel.referenceAudioFile)
    removeReferenceAudio(channel.designAudioFile)
    channel.voiceMode = 'voice'
    channel.voiceDescription = ''
    delete channel.referenceAudioFile
    delete channel.referenceMimeType
    delete channel.designAudioFile
    delete channel.designMimeType
    return channel
  }
  if (
    input.voiceMode === 'voice' ||
    input.voiceMode === 'clone' ||
    input.voiceMode === 'design'
  ) {
    channel.voiceMode = input.voiceMode
  }
  if (input.voiceDescription !== undefined) {
    channel.voiceDescription = input.voiceDescription.trim()
  }
  if (input.clearReferenceAudio) {
    removeReferenceAudio(channel.referenceAudioFile)
    delete channel.referenceAudioFile
    delete channel.referenceMimeType
  }
  channel.voiceMode = channel.voiceMode || 'voice'
  if (channel.voiceMode === 'design' && !(channel.voiceDescription || '').trim()) {
    throw new Error('声音设计请填写声音描述')
  }
  if (input.referenceAudio) {
    saveReferenceAudio(channel, input.referenceAudio, input.referenceMimeType)
  }
  if (channel.voiceMode === 'clone' && !channel.referenceAudioFile) {
    throw new Error('声音克隆请先上传参考音频')
  }
  return channel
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
    voiceMode: channel.voiceMode || 'voice',
    voiceDescription: channel.voiceDescription || '',
    hasReferenceAudio: !!channel.referenceAudioFile,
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
  const channel = applyVoiceConfig(buildChannel(newKey(), provider, input), input)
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
  const channel = applyVoiceConfig(buildChannel(GOOGLE_CHANNEL_KEY, 'google', input), input)
  const channels = load()
  channels.push(channel)
  persist()
  logger.info(`Builtin channel created: ${GOOGLE_CHANNEL_KEY}`)
  return channel
}

/** Built-in MiMo channel: update in place if configured, create at the reserved key otherwise. */
export function saveBuiltinMimo(input: ChannelInput): StoredChannel {
  if (getStoredChannel(MIMO_CHANNEL_KEY)) {
    return updateChannel(MIMO_CHANNEL_KEY, { ...input, provider: 'mimo' })
  }
  const channel = applyVoiceConfig(buildChannel(MIMO_CHANNEL_KEY, 'mimo', input), input)
  const channels = load()
  channels.push(channel)
  persist()
  logger.info(`Builtin channel created: ${MIMO_CHANNEL_KEY}`)
  return channel
}

/**
 * Move an existing custom MiMo channel to the reserved built-in key.
 * Returns the old key once, or null when there is nothing to migrate.
 */
export function promoteMimoToBuiltin(preferredKey?: string): { from: string; to: string } | null {
  const channels = load()
  if (channels.some((channel) => channel.key === MIMO_CHANNEL_KEY)) return null
  const preferred = preferredKey
    ? channels.find((channel) => channel.key === preferredKey && channel.provider === 'mimo')
    : undefined
  const target = preferred || channels.find((channel) => channel.provider === 'mimo')
  if (!target) return null
  const from = target.key
  target.key = MIMO_CHANNEL_KEY
  target.updatedAt = new Date().toISOString()
  persist()
  logger.info(`Builtin channel migrated: ${target.name} (${MIMO_CHANNEL_KEY})`)
  return { from, to: MIMO_CHANNEL_KEY }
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
  applyVoiceConfig(next, input)
  channels[index] = next
  persist()
  return next
}

export function deleteChannel(key: string): boolean {
  const channels = load()
  const index = channels.findIndex((channel) => channel.key === key)
  if (index < 0) return false
  removeReferenceAudio(channels[index].referenceAudioFile)
  removeReferenceAudio(channels[index].designAudioFile)
  channels.splice(index, 1)
  persist()
  return true
}
