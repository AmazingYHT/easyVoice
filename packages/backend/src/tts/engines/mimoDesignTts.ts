import { Readable } from 'stream'
import { TTSEngine, TtsOptions } from '../types'
import { MIMO_API_KEY, MIMO_BASE_URL, MIMO_DESIGN_MODEL } from '../../config'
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
    this.defaultApiKey = apiKey || MIMO_API_KEY || ''
    this.defaultBaseUrl = baseUrl || MIMO_BASE_URL || 'https://api.xiaomimimo.com/v1'
    this.defaultModel = model || MIMO_DESIGN_MODEL
  }

  private resolveCredentials(options: MiMoDesignOptions) {
    const apiKey = options.apiKey || this.defaultApiKey
    const baseUrl = options.baseUrl || this.defaultBaseUrl
    const model = options.model || this.defaultModel
    if (!apiKey) {
      throw new Error('MiMo Design TTS requires an API key. Please set it on the page or in .env (MIMO_API_KEY).')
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
      throw new Error('Input text is required.')
    }

    const { apiKey, baseUrl, model } = this.resolveCredentials(options)

    const userContent = voiceDescription || instruction
    if (!userContent) {
      throw new Error('Voice description is required for voice design.')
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
          throw new Error('Invalid MiMo API key.')
        }
        if (response.status === 429) {
          throw new Error('Rate limit exceeded for MiMo TTS.')
        }
        throw new Error(`MiMo Design TTS error ${response.status}: ${errBody}`)
      }

      const json = await response.json() as any
      const audioData = json?.choices?.[0]?.message?.audio?.data
      if (!audioData) {
        throw new Error('MiMo Design TTS returned no audio data.')
      }

      return Buffer.from(audioData, 'base64')
    } catch (error) {
      const err = error as Error
      logger.error(`MiMo Design TTS synthesis failed: ${err.message}`)
      throw new Error(`Failed to synthesize speech with MiMo Design TTS: ${err.message}`)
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
