import { MiMoDesignTtsEngine } from '../tts/engines/mimoDesignTts'
import { resolveChannelApiKey, saveDesignedVoice } from './store'
import type { StoredChannel } from './types'

/** Short probe sentence: keeps the saved sample small (well under the 10 s limit). */
const DESIGN_SAMPLE_TEXT = '你好，这是用声音设计生成的示例语音，接下来我会用这个声音为你朗读。'

/**
 * MiMo voice design returns a brand-new voice on every request, so the design is
 * not reusable by itself. Speak one short sample once, store it, and reuse it as
 * the clone reference — the designed voice then stays stable across runs.
 */
export async function generateDesignedVoiceSample(channel: StoredChannel): Promise<void> {
  const description = (channel.voiceDescription || '').trim()
  if (!description) throw new Error('声音设计请填写声音描述')
  const engine = new MiMoDesignTtsEngine(resolveChannelApiKey(channel), channel.baseUrl)
  const buffer = await engine.synthesize(DESIGN_SAMPLE_TEXT, {
    format: 'mp3',
    voiceDescription: description,
  })
  saveDesignedVoice(channel, buffer.toString('base64'), 'audio/mpeg')
}
