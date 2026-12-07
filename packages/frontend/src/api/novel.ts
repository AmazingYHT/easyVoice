import axios from 'axios'

const DEV_URL = 'http://localhost:3000/api/v1/novel'
const PROD_ROOT = (import.meta.env.VITE_API_URL as string | undefined)?.replace(/\/tts\/?$/, '') || '/api/v1'
const baseURL = import.meta.env.MODE === 'development' ? DEV_URL : `${PROD_ROOT}/novel`

const api = axios.create({ baseURL, timeout: 120000 })

export type NovelChannelKey = string
export type NovelJobStatus = 'queued' | 'running' | 'completed' | 'failed' | 'cancelled' | 'interrupted'
export type BookSource = 'upload' | 'scan'
export type BookFormat = 'txt' | 'epub' | 'pdf' | 'mobi' | 'docx' | 'doc' | 'chm' | 'zip' | 'rar'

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
  /** set when the book lives inside a .zip/.rar */
  archivePath?: string
  archiveEntry?: string
  format: BookFormat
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

export interface ExcludedBook {
  path: string
  title: string
  author?: string
  exists: boolean
}

export interface ScanProgress {
  phase: 'walking' | 'analyzing'
  processed: number
  total: number
  current?: string
  added: number
  updated: number
  removed: number
  unchanged: number
  skipped: number
  truncated: boolean
  fileLimit: number
}

export type ScanStatus = 'idle' | 'running' | 'completed' | 'failed' | 'cancelled'

export interface ScanSkipItem {
  path: string
  reason: string
}

export interface ScanTaskState extends ScanProgress {
  status: ScanStatus
  startedAt?: string
  finishedAt?: string
  cancelling?: boolean
  error?: string
  /** skipped files of the last finished scan (capped, for troubleshooting) */
  skippedItems?: ScanSkipItem[]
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
  /** the generate page saved this channel as the default, so it is used directly */
  savedDefault?: boolean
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
  /** built-in EasyVoice saved with the AI casting default */
  ai?: boolean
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

export interface NovelOutputDir {
  path: string
  exists: boolean
}

export interface NovelConfig {
  outputDir: string
  outputDirs: NovelOutputDir[]
}

export const getNovelConfig = () => request<NovelConfig>(() => api.get('/config'))

export const addNovelOutputDir = (path: string) =>
  request<NovelConfig>(() => api.post('/output-dirs', { path }))

export const removeNovelOutputDir = (path: string) =>
  request<NovelConfig>(() => api.delete('/output-dirs', { data: { path } }))

export const getLibrary = () => request<LibraryInfo>(() => api.get('/library'))

export const addLibrarySource = (path: string) =>
  request<LibraryInfo>(() => api.post('/library/sources', { path }))

export const removeLibrarySource = (path: string) =>
  request<{ info: LibraryInfo; removed: number }>(() => api.delete('/library/sources', { data: { path } }))

export const startLibraryScan = (path?: string) =>
  request<ScanTaskState>(() => api.post('/library/scan', path ? { path } : {}))

export const getLibraryScan = () => request<ScanTaskState>(() => api.get('/library/scan'))

export const cancelLibraryScan = () => request<ScanTaskState>(() => api.post('/library/scan/cancel'))

export const listExcludedBooks = () => request<ExcludedBook[]>(() => api.get('/library/excluded'))

export const restoreExcludedBooks = (paths: string[]) =>
  request<{ restored: number }>(() => api.post('/library/excluded/restore', { paths }))

export interface ShelfFolder {
  name: string
  count: number
  /** summed over every book below this folder or archive */
  charCount: number
  chapterCount: number
  fileSize: number
  addedAt: string
  updatedAt: string
}

export interface ShelfSource {
  /** absolute scan root, or the virtual key for uploads / leftovers */
  key: string
  name: string
  path?: string
  count: number
  isDefault?: boolean
  kind: 'library' | 'upload' | 'other'
}

export type ShelfBook = BookSummary & { shelfKey?: string; shelfName?: string }

export type ShelfEntry =
  | { kind: 'folder'; folder: ShelfFolder }
  | { kind: 'book'; book: ShelfBook }

export interface ShelfPage {
  /** folders and books share one order; default puts folders first */
  entries: ShelfEntry[]
  /** shelves when browsing the home page */
  shelves: ShelfSource[]
  /** shelves (home page) or folders + books (inside a shelf) — the pagination total */
  total: number
  /** books inside the current view (a folder counts every book below it) */
  scopeBooks: number
  totalAll: number
}

export type ShelfSort = 'title' | 'author' | 'chars' | 'chapters' | 'size' | 'added' | 'updated'

export const listShelfPage = (params: {
  shelf?: string
  folder?: string
  q?: string
  sort?: ShelfSort
  order?: 'asc' | 'desc'
  offset: number
  limit: number
}) => request<ShelfPage>(() => api.get('/books/shelf', { params }))

export const createBook = (title: string, text: string) =>
  request<BookSummary>(() => api.post('/books', { title, text }))

export const createBookFromFile = (name: string, data: string) =>
  request<BookSummary & { imported?: number }>(() => api.post('/books', { name, data }))

export const getBook = (id: string) => request<BookDetail>(() => api.get(`/books/${id}`))

export const getChapter = (bookId: string, index: number) =>
  request<ChapterContent>(() => api.get(`/books/${bookId}/chapters/${index}`))

export const deleteBook = (id: string) => request<{ id: string }>(() => api.delete(`/books/${id}`))

export const clearBooks = () => request<{ removed: number }>(() => api.post('/books/clear'))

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
