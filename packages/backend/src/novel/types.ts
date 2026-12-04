export type NovelChannel = string

export type BookSource = 'upload' | 'scan'

/** Content format of the book (archive-inner books report the inner txt/epub). */
export type BookFormat = 'txt' | 'epub' | 'pdf' | 'mobi' | 'docx' | 'doc' | 'chm' | 'zip' | 'rar'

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
  /** absolute path of the original .txt/.epub, scan books only */
  filePath?: string
  /** display path relative to the scanned root, scan books only */
  relPath?: string
  /** absolute path of the .zip/.rar that holds this book, archive books only */
  archivePath?: string
  /** entry name inside the archive, archive books only */
  archiveEntry?: string
  format: BookFormat
  fileSize: number
  charCount: number
  chapterCount: number
  /** parser revision that produced title/chapters; older records are re-analysed on scan */
  analysisVersion?: number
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

/** A scan file hidden from the shelf that can be restored on demand. */
export interface ExcludedBook {
  path: string
  title: string
  author?: string
  /** false = the source file no longer exists; restoring it will not bring the book back */
  exists: boolean
}

/** A file the last scan could not ingest, with the reason shown in the UI. */
export interface ScanSkipItem {
  path: string
  reason: string
}

export interface ScanResult {
  added: number
  updated: number
  removed: number
  unchanged: number
  skipped: number
  skippedItems: ScanSkipItem[]
  sources: LibrarySource[]
}

export interface ScanProgress {
  phase: 'walking' | 'analyzing'
  /** walking: files discovered so far; analyzing: books processed */
  processed: number
  /** 0 while walking, then the number of discovered books */
  total: number
  current?: string
  added: number
  updated: number
  removed: number
  unchanged: number
  skipped: number
  /** library hit the single-run file cap while walking */
  truncated: boolean
  /** the cap that produced `truncated` */
  fileLimit: number
}

export type ScanStatus = 'idle' | 'running' | 'completed' | 'failed' | 'cancelled'

export interface ScanTaskState extends ScanProgress {
  status: ScanStatus
  startedAt?: string
  finishedAt?: string
  /** cancellation requested; the current book finishes first */
  cancelling?: boolean
  error?: string
  /** skipped files of the last finished scan (capped, for troubleshooting) */
  skippedItems?: ScanSkipItem[]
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
  /** the generate page saved this channel as the default, so the novel page uses it directly */
  savedDefault?: boolean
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
  /** built-in EasyVoice saved with the AI casting default (LLM assigns voices per role) */
  ai?: boolean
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
  /** custom base the user picked or typed; remembered after the job succeeds */
  outputBase?: string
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
