import { Readable } from 'stream'
import fs from 'fs/promises'
import path from 'path'
import os from 'os'
import ffmpeg from 'fluent-ffmpeg'
import { TTSEngine, TtsOptions } from '../types'
import { MIMO_API_KEY, MIMO_BASE_URL, MIMO_CLONE_MODEL, MIMO_CLONE_MAX_DURATION_S } from '../../config'
import { logger } from '../../utils/logger'

const RESPONSE_FORMATS = ['wav', 'mp3', 'pcm16'] as const
type ResponseFormat = (typeof RESPONSE_FORMATS)[number]

const MIMO_SUPPORTED_MIMES = ['audio/mpeg', 'audio/wav']

function isSupportedMime(mime: string): boolean {
  return MIMO_SUPPORTED_MIMES.includes(mime)
}

async function convertToMp3(inputBuffer: Buffer, inputMime: string): Promise<{ buffer: Buffer; mime: string }> {
  const extMap: Record<string, string> = {
    'audio/mp4': '.m4a',
    'audio/aac': '.aac',
    'audio/ogg': '.ogg',
    'audio/flac': '.flac',
    'audio/webm': '.webm',
    'audio/x-wav': '.wav',
  }
  const inputExt = extMap[inputMime] || '.dat'
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'mimo-clone-'))
  const inputPath = path.join(tmpDir, `input${inputExt}`)
  const outputPath = path.join(tmpDir, 'output.mp3')

  try {
    await fs.writeFile(inputPath, inputBuffer)
    await new Promise<void>((resolve, reject) => {
      ffmpeg(inputPath)
        .audioCodec('libmp3lame')
        .audioBitrate('128k')
        .format('mp3')
        .on('end', () => resolve())
        .on('error', (err) => reject(new Error(`Audio conversion failed: ${err.message}`)))
        .save(outputPath)
    })
    const outputBuffer = await fs.readFile(outputPath)
    return { buffer: outputBuffer, mime: 'audio/mpeg' }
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
    this.defaultApiKey = apiKey || MIMO_API_KEY || ''
    this.defaultBaseUrl = baseUrl || MIMO_BASE_URL || 'https://api.xiaomimimo.com/v1'
    this.defaultModel = model || MIMO_CLONE_MODEL
  }

  private resolveCredentials(options: MiMoCloneOptions) {
    const apiKey = options.apiKey || this.defaultApiKey
    const baseUrl = options.baseUrl || this.defaultBaseUrl
    const model = options.model || this.defaultModel
    if (!apiKey) {
      throw new Error('MiMo Clone TTS requires an API key. Please set it on the page or in .env (MIMO_API_KEY).')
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
    let mimeType = referenceMimeType

    if (!voiceBase64 && referenceAudioPath) {
      const audioBuffer = await fs.readFile(referenceAudioPath)
      voiceBase64 = audioBuffer.toString('base64')
      const ext = referenceAudioPath.split('.').pop()?.toLowerCase()
      if (ext === 'wav') mimeType = 'audio/wav'
      else if (ext === 'm4a' || ext === 'aac') mimeType = 'audio/mp4'
      else mimeType = 'audio/mpeg'
    }

    if (!voiceBase64) {
      throw new Error('Reference audio is required for voice cloning.')
    }

    if (!isSupportedMime(mimeType)) {
      logger.info(`Reference audio MIME "${mimeType}" is not supported by MiMo, converting to MP3...`)
      const inputBuffer = Buffer.from(voiceBase64, 'base64')
      const converted = await convertToMp3(inputBuffer, mimeType)
      voiceBase64 = converted.buffer.toString('base64')
      mimeType = converted.mime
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
          throw new Error('Invalid MiMo API key.')
        }
        if (response.status === 429) {
          throw new Error('Rate limit exceeded for MiMo TTS.')
        }
        throw new Error(`MiMo Clone TTS error ${response.status}: ${errBody}`)
      }

      const json = await response.json() as any
      const audioData = json?.choices?.[0]?.message?.audio?.data
      if (!audioData) {
        throw new Error('MiMo Clone TTS returned no audio data.')
      }

      return Buffer.from(audioData, 'base64')
    } catch (error) {
      const err = error as Error
      logger.error(`MiMo Clone TTS synthesis failed: ${err.message}`)
      throw new Error(`Failed to synthesize speech with MiMo Clone TTS: ${err.message}`)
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
