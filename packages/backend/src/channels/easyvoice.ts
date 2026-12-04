import fs from 'node:fs'
import path from 'node:path'
import { getStoredChannel, encryptSecret, tryDecryptSecret } from './store'

/** LLM endpoint saved alongside the AI default (key encrypted like channel keys). */
export interface EasyVoiceLlmConfig {
  baseUrl: string
  model: string
  apiKeyEnc: string
}

/**
 * Saved default of the built-in channel slot used by the novel page.
 * Without `channelKey` it is plain Edge (preset voice + prosody); with a
 * `channelKey` it delegates to that stored channel (MiMo/OpenAI/Google);
 * with `voiceMode: 'ai'` the novel job casts voices with the saved LLM.
 */
export interface EasyVoiceConfig {
  voice: string
  rate: string
  pitch: string
  volume: string
  channelKey?: string
  voiceMode?: 'ai'
  llm?: EasyVoiceLlmConfig
}

const DATA_DIR = path.join(__dirname, '..', '..', 'data')
const STORE_FILE = path.join(DATA_DIR, 'easyvoice.json')

export const DEFAULT_EASYVOICE_CONFIG: EasyVoiceConfig = {
  voice: 'zh-CN-YunxiNeural',
  rate: '+0%',
  pitch: '+0Hz',
  volume: '+0%',
}

const PERCENT_RE = /^[+-]?\d+(\.\d+)?%$/
const HZ_RE = /^[+-]?\d+(\.\d+)?Hz$/
const VOICE_RE = /^[A-Za-z0-9_-]{2,80}$/

function normalizePercent(value: unknown, fallback: string): string {
  const raw = typeof value === 'string' ? value.trim() : ''
  if (!PERCENT_RE.test(raw)) return fallback
  return Number.parseFloat(raw) === 0 ? '+0%' : raw
}

function normalizePitch(value: unknown, fallback: string): string {
  const raw = typeof value === 'string' ? value.trim() : ''
  return HZ_RE.test(raw) ? raw : fallback
}

function normalizeVoice(value: unknown, fallback: string): string {
  const raw = typeof value === 'string' ? value.trim() : ''
  return VOICE_RE.test(raw) ? raw : fallback
}

function normalizeLlm(value: unknown): EasyVoiceLlmConfig | undefined {
  if (!value || typeof value !== 'object') return undefined
  const raw = value as Record<string, unknown>
  const baseUrl = typeof raw.baseUrl === 'string' ? raw.baseUrl.trim() : ''
  const model = typeof raw.model === 'string' ? raw.model.trim() : ''
  const apiKeyEnc = typeof raw.apiKeyEnc === 'string' ? raw.apiKeyEnc : ''
  if (!baseUrl && !model && !apiKeyEnc) return undefined
  return { baseUrl, model, apiKeyEnc }
}

export function getEasyVoiceConfig(): EasyVoiceConfig {
  try {
    const parsed = JSON.parse(fs.readFileSync(STORE_FILE, 'utf8')) as Partial<EasyVoiceConfig>
    const config: EasyVoiceConfig = {
      voice: normalizeVoice(parsed.voice, DEFAULT_EASYVOICE_CONFIG.voice),
      rate: normalizePercent(parsed.rate, DEFAULT_EASYVOICE_CONFIG.rate),
      pitch: normalizePitch(parsed.pitch, DEFAULT_EASYVOICE_CONFIG.pitch),
      volume: normalizePercent(parsed.volume, DEFAULT_EASYVOICE_CONFIG.volume),
    }
    if (typeof parsed.channelKey === 'string' && parsed.channelKey.trim()) {
      config.channelKey = parsed.channelKey.trim()
    }
    if (parsed.voiceMode === 'ai') {
      config.voiceMode = 'ai'
      const llm = normalizeLlm(parsed.llm)
      if (llm) config.llm = llm
    }
    return config
  } catch {
    return { ...DEFAULT_EASYVOICE_CONFIG }
  }
}

/** Whether the saved default holds actual values (written by the save UI, not an empty `{}`). */
export function hasSavedEasyVoiceConfig(): boolean {
  try {
    const parsed = JSON.parse(fs.readFileSync(STORE_FILE, 'utf8')) as Record<string, unknown>
    if (['voice', 'rate', 'pitch', 'volume', 'channelKey'].some(
      (key) => typeof parsed[key] === 'string' && (parsed[key] as string).trim() !== ''
    )) return true
    return parsed.voiceMode === 'ai' || !!normalizeLlm(parsed.llm)
  } catch {
    return false
  }
}

/** LLM credentials for novel jobs when the AI default is active; undefined otherwise. */
export function getEasyVoiceLlm(): { baseURL?: string; apiKey?: string; model?: string } | undefined {
  const config = getEasyVoiceConfig()
  if (config.voiceMode !== 'ai') return undefined
  let apiKey = ''
  if (config.llm?.apiKeyEnc) {
    apiKey = tryDecryptSecret(config.llm.apiKeyEnc) ?? ''
  }
  return {
    baseURL: config.llm?.baseUrl || undefined,
    apiKey: apiKey || undefined,
    model: config.llm?.model || undefined,
  }
}

/** Keep the saved default pointing at a channel after its key is migrated. */
export function repointEasyVoiceChannel(from: string, to: string): void {
  if (!fs.existsSync(STORE_FILE)) return
  const config = getEasyVoiceConfig()
  if (config.channelKey !== from) return
  config.channelKey = to
  fs.writeFileSync(STORE_FILE, JSON.stringify(config, null, 2), { mode: 0o600 })
}

function nextLlmConfig(input: unknown, current: EasyVoiceLlmConfig | undefined): EasyVoiceLlmConfig | undefined {
  if (!input || typeof input !== 'object') return current
  const raw = input as Record<string, unknown>
  const baseUrl = typeof raw.baseUrl === 'string' ? raw.baseUrl.trim() : current?.baseUrl || ''
  const model = typeof raw.model === 'string' ? raw.model.trim() : current?.model || ''
  const apiKey = typeof raw.apiKey === 'string' ? raw.apiKey.trim() : ''
  const apiKeyEnc = apiKey ? encryptSecret(apiKey) : current?.apiKeyEnc || ''
  if (!baseUrl && !model && !apiKeyEnc) return undefined
  return { baseUrl, model, apiKeyEnc }
}

/**
 * Save the default. `channelKey: null` (or empty) switches back to built-in Edge;
 * omitting it keeps the current target. `voiceMode: 'ai'` stores the AI casting
 * default (key encrypted); `voiceMode: 'preset'` clears it. A channel key must be
 * a usable novel channel.
 */
export function saveEasyVoiceConfig(input: Record<string, unknown>): EasyVoiceConfig {
  const current = getEasyVoiceConfig()
  const next: EasyVoiceConfig = {
    voice: normalizeVoice(input.voice, current.voice),
    rate: normalizePercent(input.rate, current.rate),
    pitch: normalizePitch(input.pitch, current.pitch),
    volume: normalizePercent(input.volume, current.volume),
  }

  if (input.channelKey === null) {
    next.channelKey = undefined
  } else if (typeof input.channelKey === 'string') {
    const key = input.channelKey.trim()
    if (!key) {
      next.channelKey = undefined
    } else {
      const stored = getStoredChannel(key)
      if (!stored || !stored.enabled || !stored.supportsNovel) {
        throw new Error('该渠道不存在或未开启小说转有声')
      }
      next.channelKey = key
    }
  } else if (current.channelKey) {
    next.channelKey = current.channelKey
  }

  if (input.voiceMode === 'ai') {
    next.channelKey = undefined
    next.voiceMode = 'ai'
    const llm = nextLlmConfig(input.llm, current.llm)
    if (llm) next.llm = llm
  } else if (input.voiceMode === 'preset' || next.channelKey) {
    // switching back to preset (or to a stored channel) drops the AI default
  } else if (current.voiceMode === 'ai') {
    next.voiceMode = 'ai'
    if (current.llm) next.llm = current.llm
  }

  if (!next.voiceMode) {
    delete next.voiceMode
    delete next.llm
  }

  fs.mkdirSync(DATA_DIR, { recursive: true })
  fs.writeFileSync(STORE_FILE, JSON.stringify(next, null, 2), { mode: 0o600 })
  return next
}
