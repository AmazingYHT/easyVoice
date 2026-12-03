import { generateDesignedVoiceSample } from '../src/channels/designVoice'
import { MiMoDesignTtsEngine } from '../src/tts/engines/mimoDesignTts'
import * as store from '../src/channels/store'
import type { StoredChannel } from '../src/channels/types'

jest.mock('../src/tts/engines/mimoDesignTts', () => ({ MiMoDesignTtsEngine: jest.fn() }))

function mimoChannel(description = '温柔甜美的年轻女声'): StoredChannel {
  const now = new Date().toISOString()
  return {
    key: 'mimo',
    name: 'MiMo',
    provider: 'mimo',
    baseUrl: 'https://api.xiaomimimo.com/v1',
    model: 'mimo-v2.5-tts',
    defaultVoice: '冰糖',
    instruction: '',
    voiceMode: 'design',
    voiceDescription: description,
    supportsNovel: true,
    enabled: true,
    apiKeyEnc: 'enc',
    createdAt: now,
    updatedAt: now,
  }
}

describe('generateDesignedVoiceSample', () => {
  beforeEach(() => jest.clearAllMocks())
  afterEach(() => jest.restoreAllMocks())

  it('designs one sample with the description and stores it', async () => {
    const synthesize = jest.fn().mockResolvedValue(Buffer.from('sample'))
    ;(MiMoDesignTtsEngine as unknown as jest.Mock).mockImplementation(() => ({ synthesize }))
    jest.spyOn(store, 'resolveChannelApiKey').mockReturnValue('sk-test')
    const save = jest.spyOn(store, 'saveDesignedVoice').mockImplementation(() => undefined)

    const channel = mimoChannel()
    await generateDesignedVoiceSample(channel)

    expect(MiMoDesignTtsEngine).toHaveBeenCalledWith('sk-test', channel.baseUrl)
    expect(synthesize).toHaveBeenCalledWith(expect.any(String), {
      format: 'mp3',
      voiceDescription: '温柔甜美的年轻女声',
    })
    expect(save).toHaveBeenCalledWith(channel, Buffer.from('sample').toString('base64'), 'audio/mpeg')
  })

  it('requires a description', async () => {
    await expect(generateDesignedVoiceSample(mimoChannel('  '))).rejects.toThrow(
      '声音设计请填写声音描述'
    )
  })
})
