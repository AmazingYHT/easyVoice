import axios from 'axios'

const DEV_URL = 'http://localhost:3000/api/v1/audio'
const PROD_ROOT = (import.meta.env.VITE_API_URL as string | undefined)?.replace(/\/tts\/?$/, '') || '/api/v1'
const baseURL = import.meta.env.MODE === 'development' ? DEV_URL : `${PROD_ROOT}/audio`

const api = axios.create({ baseURL, timeout: 30000 })

export interface AudioStorageInfo {
  files: number
  bytes: number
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

export const getAudioStorage = () => request<AudioStorageInfo>(() => api.get('/storage'))

export const clearAudioStorage = () => request<AudioStorageInfo>(() => api.delete('/storage'))
