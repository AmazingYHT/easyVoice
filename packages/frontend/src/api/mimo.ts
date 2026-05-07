import axios from 'axios'

const DEV_URL = 'http://localhost:3000/api/v1/mimo'
const PROD_URL = import.meta.env.VITE_MIMO_API_URL || '/api/v1/mimo'
const baseURL = import.meta.env.MODE === 'development' ? DEV_URL : PROD_URL

const api = axios.create({
  baseURL,
  timeout: 120000,
})

export interface ResponseWrapper<T> {
  success: boolean
  data?: T
  code: number
  message?: string
}

export interface MiMoGenerateRequest {
  text: string
  voice?: string
  format?: string
  instruction?: string
  model?: string
  apiKey?: string
  baseUrl?: string
}

export interface MiMoCloneRequest {
  text: string
  format?: string
  instruction?: string
  referenceAudio: string
  referenceMimeType?: string
  model?: string
  apiKey?: string
  baseUrl?: string
}

export interface MiMoDesignRequest {
  text: string
  format?: string
  voiceDescription?: string
  instruction?: string
  model?: string
  apiKey?: string
  baseUrl?: string
}

export interface MiMoGenerateResponse {
  audio: string
  file: string
  size?: number
}

export interface MiMoVoice {
  name: string
  gender: string
  desc: string
}

export interface MiMoStatus {
  registered: boolean
  engines: Array<{ name: string; voices: string[] }>
}

function buildHeaders(apiKey?: string, baseUrl?: string) {
  const headers: Record<string, string> = {}
  if (apiKey) headers['x-mimo-api-key'] = apiKey
  if (baseUrl) headers['x-mimo-base-url'] = baseUrl
  return headers
}

function extractPayload(data: MiMoGenerateRequest | MiMoCloneRequest | MiMoDesignRequest) {
  const { apiKey, baseUrl, ...payload } = data
  return { payload, headers: buildHeaders(apiKey, baseUrl) }
}

export const mimoGenerate = async (data: MiMoGenerateRequest) => {
  const { payload, headers } = extractPayload(data)
  const response = await api.post<ResponseWrapper<MiMoGenerateResponse>>('/generate', payload, { headers })
  if (response.data?.code !== 200 || !response.data?.success) {
    throw new Error(response.data?.message || 'MiMo 语音生成失败')
  }
  return response.data
}

export const mimoClone = async (data: MiMoCloneRequest) => {
  const { payload, headers } = extractPayload(data)
  const response = await api.post<ResponseWrapper<MiMoGenerateResponse>>('/clone', payload, { headers })
  if (response.data?.code !== 200 || !response.data?.success) {
    throw new Error(response.data?.message || 'MiMo 声音克隆失败')
  }
  return response.data
}

export const mimoDesign = async (data: MiMoDesignRequest) => {
  const { payload, headers } = extractPayload(data)
  const response = await api.post<ResponseWrapper<MiMoGenerateResponse>>('/design', payload, { headers })
  if (response.data?.code !== 200 || !response.data?.success) {
    throw new Error(response.data?.message || 'MiMo 声音设计失败')
  }
  return response.data
}

export const mimoCloneStream = async (data: MiMoCloneRequest) => {
  const { payload, headers } = extractPayload(data)
  const response = await api.post<ReadableStream | ResponseWrapper<MiMoGenerateResponse>>(
    '/cloneStream',
    payload,
    {
      responseType: 'stream',
      adapter: 'fetch',
      timeout: 0,
      headers,
    }
  )
  const ttsType = response.headers['x-generate-tts-type']
  const contentType = response.headers['content-type'] as string | undefined
  if (
    response.status !== 200 ||
    ttsType === 'application/json' ||
    contentType?.includes('application/json')
  ) {
    const text = await new Response(response.data as any).text()
    return JSON.parse(text)
  }
  return response.data as ReadableStream
}

export const mimoDesignStream = async (data: MiMoDesignRequest) => {
  const { payload, headers } = extractPayload(data)
  const response = await api.post<ReadableStream | ResponseWrapper<MiMoGenerateResponse>>(
    '/designStream',
    payload,
    {
      responseType: 'stream',
      adapter: 'fetch',
      timeout: 0,
      headers,
    }
  )
  const ttsType = response.headers['x-generate-tts-type']
  const contentType = response.headers['content-type'] as string | undefined
  if (
    response.status !== 200 ||
    ttsType === 'application/json' ||
    contentType?.includes('application/json')
  ) {
    const text = await new Response(response.data as any).text()
    return JSON.parse(text)
  }
  return response.data as ReadableStream
}

export const getMiMoStatus = async () => {
  const response = await api.get<ResponseWrapper<MiMoStatus>>('/status')
  return response.data
}

export const getMiMoVoices = async () => {
  const response = await api.get<ResponseWrapper<MiMoVoice[]>>('/voices')
  if (response.data?.code !== 200 || !response.data?.success) {
    throw new Error(response.data?.message || '获取 MiMo 音色列表失败')
  }
  return response.data
}

export interface MiMoModelInfo {
  id: string
  name: string
  desc: string
  default: boolean
}

export interface MiMoModels {
  tts: MiMoModelInfo[]
  clone: MiMoModelInfo[]
  design: MiMoModelInfo[]
  defaults: {
    tts: string
    clone: string
    design: string
  }
}

export const getMiMoModels = async () => {
  const response = await api.get<ResponseWrapper<MiMoModels>>('/models')
  if (response.data?.code !== 200 || !response.data?.success) {
    throw new Error(response.data?.message || '获取 MiMo 模型列表失败')
  }
  return response.data
}
