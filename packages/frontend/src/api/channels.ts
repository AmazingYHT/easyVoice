import axios from 'axios'

const DEV_URL = 'http://localhost:3000/api/v1/channels'
const PROD_ROOT = (import.meta.env.VITE_API_URL as string | undefined)?.replace(/\/tts\/?$/, '') || '/api/v1'
const baseURL = import.meta.env.MODE === 'development' ? DEV_URL : `${PROD_ROOT}/channels`

const api = axios.create({ baseURL, timeout: 180000 })

export type ChannelProvider = 'mimo' | 'openai' | 'google'
export type ChannelVoiceMode = 'voice' | 'clone' | 'design'

export interface ChannelVoice {
  id: string
  name: string
}

export interface BuiltinChannel {
  key: string
  name: string
  provider: 'edge' | 'mimo' | 'google'
  supportsNovel: boolean
  /** easyvoice only: saved preset defaults */
  defaultVoice?: string
  rate?: string
  pitch?: string
  volume?: string
  /** easyvoice only: stored channel currently saved as the built-in default */
  defaultChannelKey?: string
  defaultChannelName?: string
  /** mimo only: saved model */
  model?: string
  /** mimo / google: an API key has been saved */
  configured?: boolean
  enabled?: boolean
}

export interface EasyVoiceConfigInput {
  voice?: string
  rate?: string
  pitch?: string
  volume?: string
  /** null/empty clears the delegation and falls back to built-in Edge */
  channelKey?: string | null
  /** 'ai' saves the LLM casting default; 'preset' clears it */
  voiceMode?: 'preset' | 'ai'
  llm?: { baseUrl?: string; model?: string; apiKey?: string }
}

export interface ChannelPublic {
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
  provider?: ChannelProvider
  apiKey?: string
  baseUrl?: string
  model?: string
  defaultVoice?: string
  instruction?: string
  voiceMode?: ChannelVoiceMode
  voiceDescription?: string
  /** base64 reference audio for MiMo voice clone */
  referenceAudio?: string
  referenceMimeType?: string
  clearReferenceAudio?: boolean
  supportsNovel?: boolean
  enabled?: boolean
}

export interface ChannelTestInput {
  /** stored channel key; its stored API key/baseUrl are used when fields are omitted */
  key?: string
  provider?: ChannelProvider
  apiKey?: string
  baseUrl?: string
  model?: string
  defaultVoice?: string
  instruction?: string
}

export interface ChannelSynthesizeRequest {
  text: string
  voice?: string
  instruction?: string
  mode?: 'voice' | 'clone' | 'design'
  referenceAudio?: string
  referenceMimeType?: string
  voiceDescription?: string
}

export interface ChannelSynthesizeResult {
  audio: string
  file: string
  size: number
}

interface ResponseWrapper<T> {
  success: boolean
  code: number
  data?: T
  message?: string
}

async function request<T>(fn: () => Promise<{ data: ResponseWrapper<T> }>): Promise<T> {
  try {
    const body = (await fn()).data
    if (!body?.success || body.code !== 200 || body.data === undefined) {
      throw new Error(body?.message || '请求失败')
    }
    return body.data
  } catch (err) {
    if (axios.isAxiosError(err)) {
      const message = (err.response?.data as ResponseWrapper<unknown> | undefined)?.message
      throw new Error(message || err.message)
    }
    throw err
  }
}

export const getChannels = () =>
  request<{ builtin: BuiltinChannel[]; channels: ChannelPublic[] }>(() => api.get('/'))

export const createChannel = (input: ChannelInput) =>
  request<ChannelPublic>(() => api.post('/', input))

export const updateChannel = (key: string, input: ChannelInput) =>
  request<ChannelPublic>(() => api.put(`/${key}`, input))

export const saveEasyVoiceConfig = (input: EasyVoiceConfigInput) =>
  request<{ voice: string; rate: string; pitch: string; volume: string; channelKey?: string; voiceMode?: 'ai' }>(() =>
    api.put('/builtin/easyvoice', input)
  )

export const testChannel = (input: ChannelTestInput) =>
  request<{ size: number }>(() => api.post('/test', input, { timeout: 0 }))

export const deleteChannel = (key: string) =>
  request<{ deleted: boolean }>(() => api.delete(`/${key}`))

export const synthesizeChannel = (key: string, body: ChannelSynthesizeRequest) =>
  request<ChannelSynthesizeResult>(() =>
    api.post(`/${key}/synthesize`, body, { timeout: 0 })
  )
