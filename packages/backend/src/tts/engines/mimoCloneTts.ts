import { Readable } from 'stream'
import crypto from 'node:crypto'
import fs from 'fs/promises'
import path from 'path'
import os from 'os'
import ffmpeg from 'fluent-ffmpeg'
import { TTSEngine, TtsOptions } from '../types'
import { logger } from '../../utils/logger'

const RESPONSE_FORMATS = ['wav', 'mp3', 'pcm16'] as const
type ResponseFormat = (typeof RESPONSE_FORMATS)[number]

const REFERENCE_EXT: Record<string, string> = {
  'audio/mpeg': '.mp3',
  'audio/mp3': '.mp3',
  'audio/wav': '.wav',
  'audio/wave': '.wav',
  'audio/x-wav': '.wav',
  'audio/mp4': '.m4a',
  'audio/m4a': '.m4a',
  'audio/x-m4a': '.m4a',
  'audio/aac': '.aac',
  'audio/ogg': '.ogg',
  'audio/flac': '.flac',
  'audio/x-flac': '.flac',
  'audio/webm': '.webm',
}

const PREPARED_CACHE_LIMIT = 4
const preparedCache = new Map<string, { base64: string; mime: string }>()

/**
 * MiMo clones fidelity from clean speech: downmix to mono, normalize loudness,
 * keep the source sample rate, cap at 30s and encode to WAV (lossless input).
 * Trimming edge silence measurably degrades similarity, so it is not done here.
 * Novel jobs send the same reference for every chunk, so cache the result.
 */
async function prepareReference(
  inputBase64: string,
  inputMime: string
): Promise<{ base64: string; mime: string }> {
  const cacheKey = crypto.createHash('sha256').update(inputMime).update(inputBase64).digest('hex')
  const cached = preparedCache.get(cacheKey)
  if (cached) return cached

  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'mimo-clone-'))
  const inputPath = path.join(tmpDir, `input${REFERENCE_EXT[inputMime] || '.dat'}`)
  const outputPath = path.join(tmpDir, 'reference.wav')

  try {
    await fs.writeFile(inputPath, Buffer.from(inputBase64, 'base64'))
    await new Promise<void>((resolve, reject) => {
      ffmpeg(inputPath)
        .audioChannels(1)
        .audioCodec('pcm_s16le')
        .audioFilters(['highpass=f=60', 'loudnorm=I=-16:TP=-1.5:LRA=11'])
        .duration(30)
        .format('wav')
        .on('end', () => resolve())
        .on('error', (err) => reject(new Error(`Reference audio preparation failed: ${err.message}`)))
        .save(outputPath)
    })
    const result = { base64: (await fs.readFile(outputPath)).toString('base64'), mime: 'audio/wav' }
    if (preparedCache.size >= PREPARED_CACHE_LIMIT) preparedCache.clear()
    preparedCache.set(cacheKey, result)
    return result
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {})
  }
}

interface MiMoCloneOptions extends TtsOptions {
  referenceAudioPath?: string
  referenceAudioBase64?: string
  referenceMimeType?: string
  instruction?: string
}

export class MiMoCloneTtsEngine implements TTSEngine {
  name = 'mimo-clone-tts'
  private defaultApiKey: string
  private defaultBaseUrl: string
  private defaultModel: string

  constructor(apiKey?: string, baseUrl?: string, model?: string) {
    this.defaultApiKey = apiKey || ''
    this.defaultBaseUrl = baseUrl || 'https://api.xiaomimimo.com/v1'
    this.defaultModel = model || 'mimo-v2.5-tts-voiceclone'
  }

  private resolveCredentials(options: MiMoCloneOptions) {
    const apiKey = options.apiKey || this.defaultApiKey
    const baseUrl = options.baseUrl || this.defaultBaseUrl
    const model = options.model || this.defaultModel
    if (!apiKey) {
      throw new Error('MiMo Clone TTS requires an API key. Configure the MiMo channel in Settings.')
    }
    return { apiKey, baseUrl, model }
  }

  async synthesize(text: string, options: MiMoCloneOptions): Promise<Buffer> {
    const {
      format = 'wav',
      referenceAudioPath,
      referenceAudioBase64,
      referenceMimeType = 'audio/mpeg',
      instruction = '',
    } = options

    if (!text || text.length === 0) {
      throw new Error('Input text is required.')
    }

    const { apiKey, baseUrl, model } = this.resolveCredentials(options)

    let voiceBase64 = referenceAudioBase64 || ''
    let mimeType: string = referenceMimeType || 'audio/mpeg'

    if (!voiceBase64 && referenceAudioPath) {
      const audioBuffer = await fs.readFile(referenceAudioPath)
      voiceBase64 = audioBuffer.toString('base64')
      const ext = referenceAudioPath.split('.').pop()?.toLowerCase()
      if (ext === 'wav') mimeType = 'audio/wav'
      else if (ext === 'm4a' || ext === 'aac') mimeType = 'audio/mp4'
      else mimeType = 'audio/mpeg'
    }

    if (!voiceBase64) {
      throw new Error('声音克隆需要先上传参考音频')
    }

    try {
      const reference = await prepareReference(voiceBase64, mimeType)
      voiceBase64 = reference.base64
      mimeType = reference.mime
    } catch (err) {
      // Native mp3/wav can still be sent as-is; other formats must be converted first.
      if (!['audio/mpeg', 'audio/mp3', 'audio/wav', 'audio/wave', 'audio/x-wav'].includes(mimeType)) {
        throw err
      }
      logger.warn(`Reference audio preparation skipped: ${(err as Error).message}`)
    }

    const responseFormat = RESPONSE_FORMATS.includes(format as ResponseFormat)
      ? format as ResponseFormat
      : 'wav'

    const messages: Array<{ role: string; content: string }> = []
    if (instruction) {
      messages.push({ role: 'user', content: instruction })
    }
    messages.push({ role: 'assistant', content: text })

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
          audio: {
            format: responseFormat,
            voice: `data:${mimeType};base64,${voiceBase64}`,
          },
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
        if (response.status === 413 || /too large|exceed|maximum/i.test(errBody)) {
          throw new Error('参考音频过大，处理后的 Base64 不能超过 10MB')
        }
        throw new Error(`MiMo 声音克隆失败（HTTP ${response.status}）：${errBody.slice(0, 300)}`)
      }

      const json = await response.json() as any
      const audioData = json?.choices?.[0]?.message?.audio?.data
      if (!audioData) {
        throw new Error('MiMo 克隆接口未返回音频数据')
      }

      return Buffer.from(audioData, 'base64')
    } catch (error) {
      const err = error as Error
      logger.error(`MiMo voice clone failed: ${err.message}`)
      throw err.message.startsWith('MiMo') ? err : new Error(`MiMo 声音克隆失败：${err.message}`)
    }
  }

  async synthesizeStream(text: string, options: MiMoCloneOptions): Promise<Readable> {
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
