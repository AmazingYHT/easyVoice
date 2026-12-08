import { Readable } from 'stream'
import { TTSEngine, TtsOptions } from '../types'
import { logger } from '../../utils/logger'

const RESPONSE_FORMATS = ['wav', 'mp3', 'pcm16'] as const
type ResponseFormat = (typeof RESPONSE_FORMATS)[number]

interface MiMoDesignOptions extends TtsOptions {
  voiceDescription?: string
  instruction?: string
}

export class MiMoDesignTtsEngine implements TTSEngine {
  name = 'mimo-design-tts'
  private defaultApiKey: string
  private defaultBaseUrl: string
  private defaultModel: string

  constructor(apiKey?: string, baseUrl?: string, model?: string) {
    this.defaultApiKey = apiKey || ''
    this.defaultBaseUrl = baseUrl || 'https://api.xiaomimimo.com/v1'
    this.defaultModel = model || 'mimo-v2.5-tts-voicedesign'
  }

  private resolveCredentials(options: MiMoDesignOptions) {
    const apiKey = options.apiKey || this.defaultApiKey
    const baseUrl = options.baseUrl || this.defaultBaseUrl
    const model = options.model || this.defaultModel
    if (!apiKey) {
      throw new Error('MiMo 渠道未配置 API Key，请在渠道设置中填写')
    }
    return { apiKey, baseUrl, model }
  }

  async synthesize(text: string, options: MiMoDesignOptions): Promise<Buffer> {
    const {
      format = 'wav',
      voiceDescription = '',
      instruction = '',
    } = options

    if (!text || text.length === 0) {
      throw new Error('合成文本为空')
    }

    const { apiKey, baseUrl, model } = this.resolveCredentials(options)

    const userContent = voiceDescription || instruction
    if (!userContent) {
      throw new Error('声音设计需要填写声音描述')
    }

    const responseFormat = RESPONSE_FORMATS.includes(format as ResponseFormat)
      ? format as ResponseFormat
      : 'wav'

    const messages = [
      { role: 'user', content: userContent },
      { role: 'assistant', content: text },
    ]

    try {
      const url = `${baseUrl}/chat/completions`
      const response = await fetch(url, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model,
          messages,
          audio: { format: responseFormat },
        }),
        signal: AbortSignal.timeout(120_000),
      })

      if (!response.ok) {
        const errBody = await response.text()
        if (response.status === 401) {
          throw new Error('MiMo API Key 无效，请检查渠道配置')
        }
        if (response.status === 429) {
          throw new Error('MiMo 请求过于频繁，请稍后重试')
        }
        throw new Error(`MiMo 声音设计失败（HTTP ${response.status}）：${errBody.slice(0, 300)}`)
      }

      const json = await response.json() as any
      const audioData = json?.choices?.[0]?.message?.audio?.data
      if (!audioData) {
        throw new Error('MiMo 设计接口未返回音频数据')
      }

      return Buffer.from(audioData, 'base64')
    } catch (error) {
      const err = error as Error
      logger.error(`MiMo Design TTS synthesis failed: ${err.message}`)
      throw err.message.startsWith('MiMo') ? err : new Error(`MiMo 声音设计失败：${err.message}`)
    }
  }

  async synthesizeStream(text: string, options: MiMoDesignOptions): Promise<Readable> {
    const buffer = await this.synthesize(text, options)
    const readable = new Readable({
      read() {
        this.push(buffer)
        this.push(null)
      },
    })
    return readable
  }

  async getSupportedLanguages(): Promise<string[]> {
    return ['zh-CN', 'en-US', 'ja-JP', 'ko-KR']
  }

  async getVoiceOptions(): Promise<string[]> {
    return ['custom']
  }
}
