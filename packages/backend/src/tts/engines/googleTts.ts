import { logger } from '../../utils/logger'

export interface GoogleTtsOptions {
  voice: string
  /** Google range 0.25–4.0, default 1 */
  speakingRate?: number
  /** semitones, Google range -20–20 */
  pitch?: number
}

const DEFAULT_VOICE = 'cmn-CN-Wavenet-A'

/** Voice names start with the locale: cmn-CN-Wavenet-A, cmn-TW-Wavenet-B, yue-HK-Wavenet-A. */
function languageCodeOf(voice: string): string {
  const parts = voice.split('-')
  return parts.length >= 2 ? `${parts[0]}-${parts[1]}` : 'cmn-CN'
}

function googleErrorMessage(raw: string): string {
  try {
    const parsed = JSON.parse(raw)
    const message = parsed?.error?.message
    return typeof message === 'string' && message ? message : raw
  } catch {
    return raw
  }
}

/** Google Cloud Text-to-Speech v1 text:synthesize with API key auth. */
export class GoogleTtsEngine {
  name = 'google-tts'

  constructor(
    private readonly apiKey: string,
    private readonly baseUrl: string
  ) {}

  async synthesize(text: string, options: GoogleTtsOptions): Promise<Buffer> {
    if (!text.trim()) throw new Error('Input text is required.')
    if (!this.apiKey) {
      throw new Error('Google TTS 未配置 API Key，请在「渠道设置 → 内置渠道」中填写')
    }

    const voice = options.voice || DEFAULT_VOICE
    const url = `${this.baseUrl.replace(/\/+$/, '')}/v1/text:synthesize?key=${encodeURIComponent(this.apiKey)}`

    const audioConfig: Record<string, unknown> = { audioEncoding: 'MP3' }
    if (typeof options.speakingRate === 'number') audioConfig.speakingRate = options.speakingRate
    if (typeof options.pitch === 'number') audioConfig.pitch = options.pitch

    let response: Response
    try {
      response = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          input: { text },
          voice: { languageCode: languageCodeOf(voice), name: voice },
          audioConfig,
        }),
        signal: AbortSignal.timeout(120_000),
      })
    } catch (error) {
      const err = error as Error
      logger.error(`Google TTS request failed: ${err.message}`)
      throw new Error(`无法连接 Google TTS：${err.message}`)
    }

    if (!response.ok) {
      const detail = googleErrorMessage(await response.text()).slice(0, 300)
      if (response.status === 400) throw new Error(`Google TTS 请求参数错误：${detail}`)
      if (response.status === 401 || response.status === 403) {
        throw new Error(`Google TTS API Key 无效或未启用 Text-to-Speech API：${detail}`)
      }
      if (response.status === 429) throw new Error('Google TTS 配额或频率受限，请稍后重试')
      logger.error(`Google TTS error ${response.status}: ${detail}`)
      throw new Error(`Google TTS 合成失败（HTTP ${response.status}）：${detail}`)
    }

    const json = (await response.json()) as { audioContent?: string }
    if (!json.audioContent) throw new Error('Google TTS 未返回音频数据')
    return Buffer.from(json.audioContent, 'base64')
  }
}
