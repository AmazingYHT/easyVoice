export type ChannelProvider = 'mimo' | 'openai' | 'google'

export type ChannelVoiceMode = 'voice' | 'clone' | 'design'

export interface ChannelVoice {
  id: string
  name: string
}

export interface StoredChannel {
  key: string
  name: string
  provider: ChannelProvider
  baseUrl: string
  model: string
  defaultVoice: string
  instruction: string
  /** MiMo only: default synthesis mode shared by the generate and novel pages */
  voiceMode?: ChannelVoiceMode
  /** MiMo only: description used by voice design */
  voiceDescription?: string
  /** MiMo only: filename under data/voice-refs (never sent to clients) */
  referenceAudioFile?: string
  referenceMimeType?: string
  /** MiMo design mode: sample spoken by the designed voice, reused for cloning */
  designAudioFile?: string
  designMimeType?: string
  supportsNovel: boolean
  enabled: boolean
  /** AES-256-GCM payload, never sent to clients */
  apiKeyEnc: string
  createdAt: string
  updatedAt: string
}

export interface PublicChannel {
  key: string
  name: string
  provider: ChannelProvider
  baseUrl: string
  model: string
  defaultVoice: string
  instruction: string
  voiceMode: ChannelVoiceMode
  voiceDescription: string
  hasReferenceAudio: boolean
  supportsNovel: boolean
  enabled: boolean
  voices: ChannelVoice[]
  maxChars: number
}

export interface ChannelInput {
  name?: string
  provider?: string
  apiKey?: string
  baseUrl?: string
  model?: string
  defaultVoice?: string
  instruction?: string
  voiceMode?: string
  voiceDescription?: string
  /** base64 reference audio for MiMo voice clone */
  referenceAudio?: string
  referenceMimeType?: string
  clearReferenceAudio?: boolean
  supportsNovel?: boolean
  enabled?: boolean
}
