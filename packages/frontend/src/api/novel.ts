import axios from 'axios'

const DEV_URL = 'http://localhost:3000/api/v1/novel'
const PROD_ROOT = (import.meta.env.VITE_API_URL as string | undefined)?.replace(/\/tts\/?$/, '') || '/api/v1'
const baseURL = import.meta.env.MODE === 'development' ? DEV_URL : `${PROD_ROOT}/novel`

const api = axios.create({ baseURL, timeout: 120000 })

export type NovelChannelKey = string
export type NovelJobStatus = 'queued' | 'running' | 'completed' | 'failed' | 'cancelled' | 'interrupted'
export type BookSource = 'upload' | 'scan'

export interface ChapterMeta {
  index: number
  title: string
  start: number
  end: number
  chars: number
}

export interface BookSummary {
  id: string
  title: string
  author?: string
  source: BookSource
  filePath?: string
  relPath?: string
  fileSize: number
  charCount: number
  chapterCount: number
  addedAt: string
  updatedAt: string
}

export interface BookDetail extends BookSummary {
  chapters: ChapterMeta[]
}

export interface LibrarySource {
  path: string
  isDefault: boolean
  exists: boolean
  bookCount: number
}

export interface LibraryInfo {
  defaultDir: string
  sources: LibrarySource[]
  excludedCount: number
}

export interface ScanResult {
  added: number
  updated: number
  removed: number
  unchanged: number
  skipped: number
  sources: LibrarySource[]
}

export interface NovelVoice {
  id: string
  name: string
}

export interface NovelChannel {
  key: NovelChannelKey
  name: string
  /** display name of the channel behind the built-in default alias */
  sourceName?: string
  maxChars: number
  defaultVoice: string
  /** saved prosody defaults (built-in EasyVoice only) */
  defaultRate?: string
  defaultPitch?: string
  defaultVolume?: string
  voices: NovelVoice[]
  /** edge = built-in EasyVoice; custom channels ignore rate/pitch/volume */
  provider?: 'edge' | 'mimo' | 'openai' | 'google'
  /** MiMo only: saved synthesis mode shared with the generate page */
  voiceMode?: 'voice' | 'clone' | 'design'
  voiceDescription?: string
  /** channel-level style instruction (custom channels) */
  instruction?: string
}

export interface NovelOutput {
  name: string
  url: string
  size: number
  path?: string
  fromIndex: number
  toIndex: number
  chapters: number[]
}

export interface NovelJob {
  id: string
  bookId: string
  bookTitle: string
  status: NovelJobStatus
  createdAt: string
  updatedAt: string
  progress: number
  totalChapters: number
  doneChapters: number
  chaptersPerFile: number
  chapterIndices: number[]
  channel: NovelChannelKey
  voice: string
  rate: string
  pitch: string
  volume: string
  outputs: NovelOutput[]
  outputDir?: string
  current?: string
  error?: string
}

export interface ChapterContent {
  index: number
  title: string
  content: string
  chars: number
}

export interface ConvertPayload {
  channel: NovelChannelKey
  voice: string
  rate: string
  pitch: string
  volume: string
  chaptersPerFile: number
  chapterIndices: number[]
  outputDir?: string
}

interface ResponseWrapper<T> {
  success: boolean
  code: number
  data?: T
  message?: string
}

function unwrap<T>(body: ResponseWrapper<T>): T {
  if (!body?.success || body.code !== 200 || body.data === undefined) {
    throw new Error(body?.message || '请求失败')
  }
  return body.data
}

async function request<T>(fn: () => Promise<{ data: ResponseWrapper<T> }>): Promise<T> {
  try {
    return unwrap((await fn()).data)
  } catch (err) {
    if (axios.isAxiosError(err)) {
      const message = (err.response?.data as ResponseWrapper<unknown> | undefined)?.message
      throw new Error(message || err.message)
    }
    throw err
  }
}

export const getChannels = () => request<NovelChannel[]>(() => api.get('/channels'))

export const getNovelConfig = () => request<{ outputDir: string }>(() => api.get('/config'))

export const getLibrary = () => request<LibraryInfo>(() => api.get('/library'))

export const addLibrarySource = (path: string) =>
  request<LibraryInfo>(() => api.post('/library/sources', { path }))

export const removeLibrarySource = (path: string) =>
  request<{ info: LibraryInfo; removed: number }>(() => api.delete('/library/sources', { data: { path } }))

export const scanLibrary = (path?: string) =>
  request<ScanResult>(() => api.post('/library/scan', path ? { path } : {}))

export const clearExcludedBooks = () =>
  request<{ cleared: number }>(() => api.post('/library/excluded/clear'))

export const listBooks = () => request<BookSummary[]>(() => api.get('/books'))

export const createBook = (title: string, text: string) =>
  request<BookSummary>(() => api.post('/books', { title, text }))

export const getBook = (id: string) => request<BookDetail>(() => api.get(`/books/${id}`))

export const getChapter = (bookId: string, index: number) =>
  request<ChapterContent>(() => api.get(`/books/${bookId}/chapters/${index}`))

export const deleteBook = (id: string) => request<{ id: string }>(() => api.delete(`/books/${id}`))

export const createJob = (bookId: string, payload: ConvertPayload) =>
  request<NovelJob>(() => api.post(`/books/${bookId}/jobs`, payload))

export const listJobs = (bookId?: string) =>
  request<NovelJob[]>(() => api.get('/jobs', { params: bookId ? { bookId } : undefined }))

export const getJob = (id: string) => request<NovelJob>(() => api.get(`/jobs/${id}`))

export const cancelJob = (id: string) => request<NovelJob>(() => api.post(`/jobs/${id}/cancel`))

export const deleteJob = (id: string) => request<{ id: string }>(() => api.delete(`/jobs/${id}`))

export const clearFinishedJobs = (bookId?: string) =>
  request<{ removed: number }>(() =>
    api.post('/jobs/clear', undefined, { params: bookId ? { bookId } : undefined })
  )

export const downloadUrl = (jobId: string, index: number) => `${baseURL}/jobs/${jobId}/download/${index}`
