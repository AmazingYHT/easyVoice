import { synthesizeStored } from '../src/channels/synthesize'
import { MiMoCloneTtsEngine } from '../src/tts/engines/mimoCloneTts'
import { MiMoDesignTtsEngine } from '../src/tts/engines/mimoDesignTts'
import * as store from '../src/channels/store'
import type { StoredChannel } from '../src/channels/types'

jest.mock('../src/utils/ssrf', () => ({
  assertSafeOpenaiBaseUrlResolved: jest.fn(async (url: string) => url),
  policyFromEnv: jest.fn(() => ({})),
}))
jest.mock('../src/tts/engines/mimoCloneTts', () => ({ MiMoCloneTtsEngine: jest.fn() }))
jest.mock('../src/tts/engines/mimoDesignTts', () => ({ MiMoDesignTtsEngine: jest.fn() }))

function mimoChannel(): StoredChannel {
  const now = new Date().toISOString()
  return {
    key: 'mimo',
    name: 'MiMo',
    provider: 'mimo',
    baseUrl: 'https://api.xiaomimimo.com/v1',
    model: 'mimo-v2.5-tts',
    defaultVoice: '白桦',
    instruction: '',
    supportsNovel: true,
    enabled: true,
    apiKeyEnc: '',
    createdAt: now,
    updatedAt: now,
  }
}

describe('synthesizeStored MiMo modes', () => {
  beforeEach(() => jest.clearAllMocks())
  afterEach(() => jest.restoreAllMocks())

  it('passes clone reference audio to the engine', async () => {
    const synthesize = jest.fn().mockResolvedValue(Buffer.from('cloned'))
    ;(MiMoCloneTtsEngine as unknown as jest.Mock).mockImplementation(() => ({ synthesize }))

    const result = await synthesizeStored(mimoChannel(), 'sk-test', {
      text: '你好',
      mode: 'clone',
      referenceAudio: 'AAA',
      referenceMimeType: 'audio/mpeg',
    })

    expect(result.buffer.toString()).toBe('cloned')
    expect(synthesize).toHaveBeenCalledWith(
      '你好',
      expect.objectContaining({
        referenceAudioBase64: 'AAA',
        referenceMimeType: 'audio/mpeg',
      })
    )
  })

  it('passes the voice description to the design engine', async () => {
    const synthesize = jest.fn().mockResolvedValue(Buffer.from('designed'))
    ;(MiMoDesignTtsEngine as unknown as jest.Mock).mockImplementation(() => ({ synthesize }))

    await synthesizeStored(mimoChannel(), 'sk-test', {
      text: '你好',
      mode: 'design',
      voiceDescription: '低沉沙哑的中年男声',
    })

    expect(synthesize).toHaveBeenCalledWith(
      '你好',
      expect.objectContaining({ voiceDescription: '低沉沙哑的中年男声' })
    )
  })

  it('reuses the saved design sample through the clone engine', async () => {
    const cloneSynthesize = jest.fn().mockResolvedValue(Buffer.from('stable'))
    ;(MiMoCloneTtsEngine as unknown as jest.Mock).mockImplementation(() => ({
      synthesize: cloneSynthesize,
    }))
    jest
      .spyOn(store, 'readDesignedVoice')
      .mockReturnValue({ base64: 'DESIGN', mimeType: 'audio/mpeg' })

    const result = await synthesizeStored(mimoChannel(), 'sk-test', {
      text: '你好',
      mode: 'design',
      voiceDescription: '低沉沙哑的中年男声',
    })

    expect(result.buffer.toString()).toBe('stable')
    expect(MiMoDesignTtsEngine).not.toHaveBeenCalled()
    expect(cloneSynthesize).toHaveBeenCalledWith(
      '你好',
      expect.objectContaining({
        referenceAudioBase64: 'DESIGN',
        referenceMimeType: 'audio/mpeg',
      })
    )
  })
})
