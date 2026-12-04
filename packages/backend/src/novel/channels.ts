import { listStoredChannels, getStoredChannel } from '../channels/store'
import { getEasyVoiceConfig, hasSavedEasyVoiceConfig } from '../channels/easyvoice'
import { providerMaxChars, providerVoices } from '../channels/voices'
import type { NovelChannel, NovelChannelConfig } from './types'

/** Curated Chinese voices, mirroring the old local clean_novel.py tool. */
const EASYVOICE_VOICES = [
  { id: 'zh-CN-XiaoxiaoNeural', name: '女声-新闻/小说' },
  { id: 'zh-CN-XiaoyiNeural', name: '女声-卡通/小说' },
  { id: 'zh-CN-YunjianNeural', name: '男声-体育/小说' },
  { id: 'zh-CN-YunxiNeural', name: '男声-小说' },
  { id: 'zh-CN-YunxiaNeural', name: '男声-卡通/小说' },
  { id: 'zh-CN-YunyangNeural', name: '男声-新闻' },
  { id: 'zh-CN-liaoning-XiaobeiNeural', name: '女声-东北话' },
  { id: 'zh-CN-shaanxi-XiaoniNeural', name: '女声-陕西话' },
  { id: 'zh-HK-HiuGaaiNeural', name: '女声-粤语(香港)' },
  { id: 'zh-HK-HiuMaanNeural', name: '女声-粤语(香港)' },
  { id: 'zh-HK-WanLungNeural', name: '男声-粤语(香港)' },
]

export function easyVoiceChannel(): NovelChannelConfig {
  const config = getEasyVoiceConfig()
  if (config.channelKey) {
    const stored = getStoredChannel(config.channelKey)
    if (stored && stored.enabled && stored.supportsNovel) {
      return {
        key: 'easyvoice',
        synthesisKey: stored.key,
        sourceName: stored.name,
        savedDefault: true,
        name: `EasyVoice（${stored.name}）`,
        maxChars: providerMaxChars(stored.provider),
        defaultVoice: stored.defaultVoice,
        voices: providerVoices(stored.provider).map((voice) => ({ id: voice.id, name: voice.name })),
        provider: stored.provider,
        instruction: stored.instruction,
        voiceMode: stored.voiceMode || 'voice',
        voiceDescription: stored.voiceDescription || '',
      }
    }
  }
  if (config.voiceMode === 'ai') {
    return {
      key: 'easyvoice',
      savedDefault: true,
      ai: true,
      name: 'EasyVoice（AI 推荐）',
      maxChars: 3000,
      defaultVoice: config.voice,
      defaultRate: config.rate,
      defaultPitch: config.pitch,
      defaultVolume: config.volume,
      voices: EASYVOICE_VOICES,
      provider: 'edge',
    }
  }
  return {
    key: 'easyvoice',
    // A saved preset is still "saved": the novel page shows it alone instead of
    // listing every channel again.
    savedDefault: !config.channelKey && hasSavedEasyVoiceConfig(),
    name: 'EasyVoice（预设）',
    maxChars: 3000,
    defaultVoice: config.voice,
    defaultRate: config.rate,
    defaultPitch: config.pitch,
    defaultVolume: config.volume,
    voices: EASYVOICE_VOICES,
    provider: 'edge',
  }
}

function toNovelChannel(key: string): NovelChannelConfig | undefined {
  const stored = getStoredChannel(key)
  if (!stored || !stored.enabled || !stored.supportsNovel) return undefined
  return {
    key: stored.key,
    name: stored.name,
    maxChars: providerMaxChars(stored.provider),
    defaultVoice: stored.defaultVoice,
    voices: providerVoices(stored.provider).map((voice) => ({ id: voice.id, name: voice.name })),
    provider: stored.provider,
    instruction: stored.instruction,
    voiceMode: stored.voiceMode || 'voice',
    voiceDescription: stored.voiceDescription || '',
  }
}

export function listNovelChannels(): NovelChannelConfig[] {
  const custom = listStoredChannels()
    .filter((channel) => channel.enabled && channel.supportsNovel)
    .map((channel) => toNovelChannel(channel.key))
    .filter((channel): channel is NovelChannelConfig => !!channel)
  return [easyVoiceChannel(), ...custom]
}

export function getChannel(key: string): NovelChannelConfig | undefined {
  if (key === 'easyvoice') return easyVoiceChannel()
  return toNovelChannel(key)
}

export function isNovelChannel(key: string): key is NovelChannel {
  return !!getChannel(key)
}
