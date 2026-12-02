export type ChannelProvider = 'mimo' | 'openai' | 'google'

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
  supportsNovel?: boolean
  enabled?: boolean
}
