import fs from 'node:fs'
import path from 'node:path'
import { getStoredChannel } from './store'

/**
 * Saved default of the built-in channel slot used by the novel page.
 * Without `channelKey` it is plain Edge (preset voice + prosody); with a
 * `channelKey` it delegates to that stored channel (MiMo/OpenAI/Google).
 */
export interface EasyVoiceConfig {
  voice: string
  rate: string
  pitch: string
  volume: string
  channelKey?: string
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
    return config
  } catch {
    return { ...DEFAULT_EASYVOICE_CONFIG }
  }
}

/** Whether the user has explicitly saved a default (preset or a channel). */
export function hasSavedEasyVoiceConfig(): boolean {
  return fs.existsSync(STORE_FILE)
}

/** Keep the saved default pointing at a channel after its key is migrated. */
export function repointEasyVoiceChannel(from: string, to: string): void {
  if (!fs.existsSync(STORE_FILE)) return
  const config = getEasyVoiceConfig()
  if (config.channelKey !== from) return
  config.channelKey = to
  fs.writeFileSync(STORE_FILE, JSON.stringify(config, null, 2), { mode: 0o600 })
}

/**
 * Save the default. `channelKey: null` (or empty) switches back to built-in Edge;
 * omitting it keeps the current target. A channel key must be a usable novel channel.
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

  fs.mkdirSync(DATA_DIR, { recursive: true })
  fs.writeFileSync(STORE_FILE, JSON.stringify(next, null, 2), { mode: 0o600 })
  return next
}
