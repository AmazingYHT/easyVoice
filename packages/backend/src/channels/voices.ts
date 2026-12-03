import type { ChannelProvider, ChannelVoice } from './types'

export const CHANNEL_PROVIDERS: ChannelProvider[] = ['mimo', 'openai', 'google']

export const PROVIDER_DEFAULTS: Record<
  ChannelProvider,
  { baseUrl: string; model: string; defaultVoice: string; maxChars: number }
> = {
  mimo: {
    baseUrl: 'https://api.xiaomimimo.com/v1',
    model: 'mimo-v2.5-tts',
    defaultVoice: '冰糖',
    maxChars: 1500,
  },
  openai: {
    baseUrl: 'https://api.openai.com/v1',
    model: 'gpt-4o-mini-tts',
    defaultVoice: 'alloy',
    maxChars: 3800,
  },
  google: {
    baseUrl: 'https://texttospeech.googleapis.com',
    // Google v1 text:synthesize has no model parameter; the voice name encodes the tier.
    model: '',
    defaultVoice: 'cmn-CN-Wavenet-A',
    // v1 limit is 5000 bytes per request; 1500 CJK chars ≈ 4500 bytes.
    maxChars: 1500,
  },
}

const MIMO_VOICES: ChannelVoice[] = [
  { id: '冰糖', name: '冰糖 · 温柔甜美' },
  { id: '茉莉', name: '茉莉 · 清新自然' },
  { id: '苏打', name: '苏打 · 活泼明快' },
  { id: '白桦', name: '白桦 · 沉稳磁性' },
  { id: 'Mia', name: 'Mia · English female' },
  { id: 'Chloe', name: 'Chloe · English female' },
  { id: 'Milo', name: 'Milo · English male' },
  { id: 'Dean', name: 'Dean · English male' },
]

const OPENAI_VOICES: ChannelVoice[] = [
  { id: 'alloy', name: 'Alloy · 中性' },
  { id: 'echo', name: 'Echo · 男声' },
  { id: 'fable', name: 'Fable · 英伦' },
  { id: 'onyx', name: 'Onyx · 低沉男声' },
  { id: 'nova', name: 'Nova · 女声' },
  { id: 'shimmer', name: 'Shimmer · 柔和女声' },
]

const GOOGLE_VOICES: ChannelVoice[] = [
  { id: 'cmn-CN-Wavenet-A', name: '普通话 · 女声 A（WaveNet）' },
  { id: 'cmn-CN-Wavenet-B', name: '普通话 · 男声 B（WaveNet）' },
  { id: 'cmn-CN-Wavenet-C', name: '普通话 · 女声 C（WaveNet）' },
  { id: 'cmn-CN-Wavenet-D', name: '普通话 · 男声 D（WaveNet）' },
  { id: 'cmn-CN-Standard-A', name: '普通话 · 女声 A（标准）' },
  { id: 'cmn-CN-Standard-B', name: '普通话 · 男声 B（标准）' },
  { id: 'cmn-CN-Standard-C', name: '普通话 · 女声 C（标准）' },
  { id: 'cmn-CN-Standard-D', name: '普通话 · 男声 D（标准）' },
  { id: 'cmn-CN-Chirp3-HD-Aoede', name: '普通话 · Chirp3 HD Aoede' },
  { id: 'cmn-CN-Chirp3-HD-Charon', name: '普通话 · Chirp3 HD Charon' },
  { id: 'cmn-CN-Chirp3-HD-Fenrir', name: '普通话 · Chirp3 HD Fenrir' },
  { id: 'cmn-CN-Chirp3-HD-Kore', name: '普通话 · Chirp3 HD Kore' },
  { id: 'cmn-CN-Chirp3-HD-Leda', name: '普通话 · Chirp3 HD Leda' },
  { id: 'cmn-CN-Chirp3-HD-Orus', name: '普通话 · Chirp3 HD Orus' },
  { id: 'cmn-CN-Chirp3-HD-Puck', name: '普通话 · Chirp3 HD Puck' },
  { id: 'cmn-CN-Chirp3-HD-Zephyr', name: '普通话 · Chirp3 HD Zephyr' },
  { id: 'cmn-TW-Wavenet-A', name: '台湾普通话 · 女声 A（WaveNet）' },
  { id: 'cmn-TW-Wavenet-B', name: '台湾普通话 · 男声 B（WaveNet）' },
  { id: 'cmn-TW-Wavenet-C', name: '台湾普通话 · 女声 C（WaveNet）' },
  { id: 'yue-HK-Wavenet-A', name: '粤语 · 女声 A（WaveNet）' },
  { id: 'yue-HK-Wavenet-B', name: '粤语 · 男声 B（WaveNet）' },
  { id: 'yue-HK-Wavenet-C', name: '粤语 · 女声 C（WaveNet）' },
  { id: 'yue-HK-Wavenet-D', name: '粤语 · 男声 D（WaveNet）' },
]

export function normalizeProvider(value: unknown): ChannelProvider | undefined {
  return CHANNEL_PROVIDERS.includes(value as ChannelProvider)
    ? (value as ChannelProvider)
    : undefined
}

export function providerVoices(provider: ChannelProvider): ChannelVoice[] {
  if (provider === 'mimo') return [...MIMO_VOICES]
  if (provider === 'google') return [...GOOGLE_VOICES]
  return [...OPENAI_VOICES]
}

export function providerMaxChars(provider: ChannelProvider): number {
  return PROVIDER_DEFAULTS[provider].maxChars
}

export function providerBaseUrl(provider: ChannelProvider): string {
  return PROVIDER_DEFAULTS[provider].baseUrl
}

export function providerModel(provider: ChannelProvider): string {
  return PROVIDER_DEFAULTS[provider].model
}

export function providerDefaultVoice(provider: ChannelProvider): string {
  return PROVIDER_DEFAULTS[provider].defaultVoice
}

/**
 * Curated providers only accept their own voice ids; OpenAI-compatible vendors
 * accept arbitrary voice ids, so a non-empty value is kept as-is.
 */
export function normalizeVoiceId(provider: ChannelProvider, voice: string | undefined): string {
  const value = (voice || '').trim()
  if (provider === 'openai') return value || providerDefaultVoice(provider)
  const found = providerVoices(provider).find((item) => item.id === value)
  return found ? found.id : providerDefaultVoice(provider)
}
