export type NovelChannel = string

export type BookSource = 'upload' | 'scan'

export interface ChapterMeta {
  /** 0-based index inside the book */
  index: number
  title: string
  /** JS string offsets into the cleaned source text */
  start: number
  end: number
  chars: number
}

export interface BookSummary {
  id: string
  title: string
  author?: string
  /** scan = discovered under a library directory, upload = imported via browser */
  source: BookSource
  /** absolute path of the original .txt, scan books only */
  filePath?: string
  /** display path relative to the scanned root, scan books only */
  relPath?: string
  fileSize: number
  charCount: number
  chapterCount: number
  addedAt: string
  /** file mtime for scan books, import time for uploads */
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

export interface NovelChannelConfig {
  key: NovelChannel
  /** stored channel key used for synthesis when `key` is an alias (built-in default) */
  synthesisKey?: string
  /** display name of the channel behind an alias */
  sourceName?: string
  name: string
  /** soft limit for one TTS request */
  maxChars: number
  defaultVoice: string
  /** saved prosody defaults (built-in EasyVoice only) */
  defaultRate?: string
  defaultPitch?: string
  defaultVolume?: string
  voices: NovelVoice[]
  /** edge = built-in EasyVoice, otherwise a custom channel provider */
  provider?: 'edge' | 'mimo' | 'openai' | 'google'
  /** channel-level style instruction (custom channels) */
  instruction?: string
  /** MiMo only: saved synthesis mode (voice / clone / design) */
  voiceMode?: 'voice' | 'clone' | 'design'
  /** MiMo only: saved voice design description */
  voiceDescription?: string
}

export type NovelJobStatus =
  | 'queued'
  | 'running'
  | 'completed'
  | 'failed'
  | 'cancelled'
  | 'interrupted'

export interface NovelOutput {
  name: string
  /** playable stream URL through the backend (absolute in dev, root-relative in prod) */
  url: string
  size: number
  /** absolute path on the server, shown to the operator and used for downloads */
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
  channel: NovelChannel
  voice: string
  rate: string
  pitch: string
  volume: string
  outputs: NovelOutput[]
  /** absolute folder that holds this job's MP3s */
  outputDir?: string
  current?: string
  error?: string
}

export interface ConvertOptions {
  channel: NovelChannel
  voice: string
  rate: string
  pitch: string
  volume: string
  chaptersPerFile: number
  chapterIndices?: number[]
  /** custom output base; relative paths resolve against the project root */
  outputDir?: string
}
