import { fetcher } from '../utils/request'
import { MiMoTtsEngine } from '../tts/engines/mimoTts'
import { MiMoCloneTtsEngine } from '../tts/engines/mimoCloneTts'
import { MiMoDesignTtsEngine } from '../tts/engines/mimoDesignTts'
import { GoogleTtsEngine } from '../tts/engines/googleTts'
import { assertSafeOpenaiBaseUrlResolved, policyFromEnv } from '../utils/ssrf'
import { getStoredChannel, readDesignedVoice, readReferenceAudio, resolveChannelApiKey } from './store'
import { providerMaxChars } from './voices'
import type { StoredChannel } from './types'

export type ChannelMode = 'voice' | 'clone' | 'design'

export interface ChannelSynthesizeOptions {
  text: string
  voice?: string
  instruction?: string
  mode?: ChannelMode
  referenceAudio?: string
  referenceMimeType?: string
  voiceDescription?: string
}

/** Characters per upstream request; the caller splits long texts. */
export function channelMaxChars(channel: StoredChannel): number {
  return providerMaxChars(channel.provider)
}

async function synthesizeOpenAI(
  channel: StoredChannel,
  apiKey: string,
  text: string,
  voice: string
): Promise<Buffer> {
  const base = await assertSafeOpenaiBaseUrlResolved(channel.baseUrl, policyFromEnv())
  try {
    const response = await fetcher.post(
      `${base}/audio/speech`,
      {
        model: channel.model,
        input: text,
        voice,
        response_format: 'mp3',
      },
      {
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        responseType: 'arraybuffer',
        timeout: 120000,
      }
    )
    return Buffer.from(response.data)
  } catch (error) {
    const err = error as any
    if (err.response?.status === 401) throw new Error('OpenAI API Key 无效')
    if (err.response?.status === 429) throw new Error('渠道请求过于频繁，请稍后重试')
    const detail = err.response?.data
    const message =
      (Buffer.isBuffer(detail) ? detail.toString('utf8') : JSON.stringify(detail || '')) || err.message
    throw new Error(`渠道合成失败：${String(message).slice(0, 300)}`)
  }
}

export async function synthesizeStored(
  channel: StoredChannel,
  apiKey: string,
  options: ChannelSynthesizeOptions
): Promise<{ buffer: Buffer; maxChars: number }> {
  const text = options.text?.trim()
  if (!text) throw new Error('合成文本为空')

  const voice = options.voice || channel.defaultVoice
  const instruction = (options.instruction ?? channel.instruction ?? '').trim()

  if (channel.provider === 'openai') {
    return {
      buffer: await synthesizeOpenAI(channel, apiKey, text, voice),
      maxChars: channelMaxChars(channel),
    }
  }

  if (channel.provider === 'google') {
    const base = await assertSafeOpenaiBaseUrlResolved(channel.baseUrl, policyFromEnv())
    const engine = new GoogleTtsEngine(apiKey, base)
    return {
      buffer: await engine.synthesize(text, { voice }),
      maxChars: channelMaxChars(channel),
    }
  }

  const mode: ChannelMode =
    options.mode === 'clone' || options.mode === 'design'
      ? options.mode
      : options.mode === 'voice'
        ? 'voice'
        : channel.voiceMode || 'voice'
  await assertSafeOpenaiBaseUrlResolved(channel.baseUrl, policyFromEnv())

  if (mode === 'clone') {
    let referenceAudio = options.referenceAudio
    let referenceMimeType = options.referenceMimeType
    if (!referenceAudio) {
      const saved = readReferenceAudio(channel)
      if (saved) {
        referenceAudio = saved.base64
        referenceMimeType = saved.mimeType
      }
    }
    if (!referenceAudio) throw new Error('该渠道未保存参考音频，请先上传')
    // Clone/design use MiMo's dedicated models (channel.model is the base voice model).
    const engine = new MiMoCloneTtsEngine(apiKey, channel.baseUrl)
    const buffer = await engine.synthesize(text, {
      format: 'mp3',
      instruction,
      referenceAudioBase64: referenceAudio,
      referenceMimeType,
    })
    return { buffer, maxChars: channelMaxChars(channel) }
  }
  if (mode === 'design') {
    const description = (options.voiceDescription || channel.voiceDescription || '').trim()
    if (!description) throw new Error('请填写声音描述')
    const designed = readDesignedVoice(channel)
    if (designed) {
      // Reuse the saved design sample so the designed voice stays stable across runs.
      const engine = new MiMoCloneTtsEngine(apiKey, channel.baseUrl)
      const buffer = await engine.synthesize(text, {
        format: 'mp3',
        instruction,
        referenceAudioBase64: designed.base64,
        referenceMimeType: designed.mimeType,
      })
      return { buffer, maxChars: channelMaxChars(channel) }
    }
    const engine = new MiMoDesignTtsEngine(apiKey, channel.baseUrl)
    const buffer = await engine.synthesize(text, {
      format: 'mp3',
      voiceDescription: description,
      instruction,
    })
    return { buffer, maxChars: channelMaxChars(channel) }
  }

  const engine = new MiMoTtsEngine(apiKey, channel.baseUrl, channel.model)
  const buffer = await engine.synthesize(text, {
    voice,
    format: 'mp3',
    instruction,
  })
  return { buffer, maxChars: channelMaxChars(channel) }
}

export async function synthesizeChannel(
  key: string,
  options: ChannelSynthesizeOptions
): Promise<{ buffer: Buffer; maxChars: number }> {
  const channel = getStoredChannel(key)
  if (!channel) throw new Error('渠道不存在')
  if (!channel.enabled) throw new Error('渠道已停用')
  return synthesizeStored(channel, resolveChannelApiKey(channel), options)
}
