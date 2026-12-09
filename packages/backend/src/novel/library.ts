import fs from 'fs/promises'
import path from 'path'
import { NOVEL_DIR, NOVEL_LIBRARY_DIR } from '../config'
import { MAX_NOVELS, archiveKindOf, openArchive } from './archive'
import type { ArchiveReader } from './archive'
import {
  ANALYSIS_VERSION,
  analyseBuffer,
  analyseTextFile,
  flattenArchiveRelPath,
  formatOfName,
  listIndexedBooks,
  parseFileName,
  scanBookId,
  updateBooks,
} from './storage'
import type {
  BookFormat,
  BookSummary,
  ExcludedBook,
  LibraryInfo,
  LibrarySource,
  ScanProgress,
  ScanResult,
  ScanSkipItem,
} from './types'

const LIBRARY_STATE = path.join(NOVEL_DIR, 'library.json')
const MAX_FILE_SIZE = 60 * 1024 * 1024
// Files above this size parse one at a time so their buffers never overlap.
const PARALLEL_FILE_SIZE = 50 * 1024 * 1024
// EPUB/DOCX/CHM are parsed with positional file reads that only load the text
// documents, so illustrated or video-heavy books can be far larger.
const MAX_STREAM_SIZE = 2 * 1024 * 1024 * 1024
const STREAMABLE_EXTENSIONS = new Set(['.epub', '.docx', '.chm'])

function sizeLimitOf(filePath: string): number {
  return STREAMABLE_EXTENSIONS.has(path.extname(filePath).toLowerCase())
    ? MAX_STREAM_SIZE
    : MAX_FILE_SIZE
}

function formatSizeLimit(limit: number): string {
  const gb = limit / (1024 * 1024 * 1024)
  return gb >= 1 ? `${gb}GB` : `${Math.round(limit / (1024 * 1024))}MB`
}
// Large libraries need a generous cap; hitting it is reported as `truncated`.
export const MAX_SCAN_FILES = 200000
// Skipped entries kept for the UI; the count in `skipped` still covers everything.
const MAX_SKIPPED_ITEMS = 200
const MAX_DEPTH = 16
const SKIP_DIRS = new Set(['node_modules', '.git', '.svn', '__pycache__', 'audio', '.cache'])

/** Serializes big-file parses; the queue is shared across scan workers. */
let heavyLock: Promise<unknown> = Promise.resolve()
function withHeavyLock<T>(fn: () => Promise<T>): Promise<T> {
  const run = heavyLock.then(fn, fn)
  heavyLock = run.then(
    () => undefined,
    () => undefined
  )
  return run
}

interface LibraryState {
  sources: string[]
  excluded: string[]
}

let stateLock: Promise<unknown> = Promise.resolve()
function withStateLock<T>(fn: () => Promise<T>): Promise<T> {
  const run = stateLock.then(fn, fn)
  stateLock = run.then(
    () => undefined,
    () => undefined
  )
  return run
}

const samePath = (a: string, b: string): boolean => {
  const left = path.resolve(a)
  const right = path.resolve(b)
  return process.platform === 'win32' ? left.toLowerCase() === right.toLowerCase() : left === right
}

/** Exclusion keys for books inside archives are `archiveKey\u0001entry`. */
const EXCLUSION_SEP = '\u0001'

function pathKey(filePath: string): string {
  const resolved = path.resolve(filePath)
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved
}

function exclusionKeyOf(filePath: string, archiveEntry?: string): string {
  const base = pathKey(filePath)
  return archiveEntry ? `${base}${EXCLUSION_SEP}${archiveEntry}` : base
}

function splitExclusion(key: string): { base: string; entry?: string } {
  const index = key.indexOf(EXCLUSION_SEP)
  return index < 0 ? { base: key } : { base: key.slice(0, index), entry: key.slice(index + 1) }
}

/** Legacy entries are absolute paths; archive entries keep the raw inner name. */
function normalizeExclusion(raw: string): string {
  const { base, entry } = splitExclusion(raw)
  return entry ? `${pathKey(base)}${EXCLUSION_SEP}${entry}` : pathKey(base)
}

/** True when `child` is strictly inside `parent`. */
function isInside(child: string, parent: string): boolean {
  const rel = path.relative(path.resolve(parent), path.resolve(child))
  return !!rel && !rel.startsWith('..') && !path.isAbsolute(rel)
}

function defaultState(): LibraryState {
  return { sources: [path.resolve(NOVEL_LIBRARY_DIR)], excluded: [] }
}

async function readState(): Promise<LibraryState> {
  let state = defaultState()
  try {
    const parsed = JSON.parse(await fs.readFile(LIBRARY_STATE, 'utf8'))
    const rawSources: unknown = parsed?.sources
    const rawExcluded: unknown = parsed?.excluded
    const sources = Array.isArray(rawSources)
      ? rawSources.filter((item: unknown): item is string => typeof item === 'string' && !!item.trim())
      : []
    const excluded = Array.isArray(rawExcluded)
      ? rawExcluded.filter((item: unknown): item is string => typeof item === 'string' && !!item.trim())
      : []
    state = {
      sources: sources.map((item) => path.resolve(item)),
      excluded: excluded.map(normalizeExclusion),
    }
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err
  }

  // The default directory always exists in the list, and is listed first.
  const sources = [path.resolve(NOVEL_LIBRARY_DIR)]
  for (const source of state.sources) {
    if (!sources.some((item) => samePath(item, source))) sources.push(source)
  }
  return { sources, excluded: state.excluded }
}

async function writeState(state: LibraryState): Promise<void> {
  await fs.writeFile(LIBRARY_STATE, JSON.stringify(state, null, 2), 'utf8')
}

async function dirExists(dir: string): Promise<boolean> {
  try {
    return (await fs.stat(dir)).isDirectory()
  } catch {
    return false
  }
}

async function toInfo(state: LibraryState, books: BookSummary[]): Promise<LibraryInfo> {
  const sources: LibrarySource[] = []
  for (const source of state.sources) {
    sources.push({
      path: source,
      isDefault: samePath(source, NOVEL_LIBRARY_DIR),
      exists: await dirExists(source),
      bookCount: books.filter(
        (book) => book.source === 'scan' && !!book.filePath && isInside(book.filePath, source)
      ).length,
    })
  }
  return { defaultDir: path.resolve(NOVEL_LIBRARY_DIR), sources, excludedCount: state.excluded.length }
}

export async function getLibraryInfo(): Promise<LibraryInfo> {
  return toInfo(await readState(), await listIndexedBooks())
}

/** Resolved scan roots, the default library directory first. */
export async function listLibrarySources(): Promise<string[]> {
  return (await readState()).sources
}

function normalizeInput(raw: unknown): string {
  const input = String(raw ?? '').trim().replace(/^["']|["']$/g, '')
  if (!input) throw new Error('请输入目录路径')
  if (!path.isAbsolute(input)) throw new Error('请填写服务器本机绝对路径')
  return path.resolve(input)
}

export async function addLibrarySource(raw: unknown): Promise<LibraryInfo> {
  const dir = normalizeInput(raw)
  if (!(await dirExists(dir))) throw new Error('目录不存在或不是文件夹')
  await withStateLock(async () => {
    const state = await readState()
    if (state.sources.some((item) => samePath(item, dir))) throw new Error('该目录已在书库中')
    state.sources.push(dir)
    await writeState(state)
  })
  return getLibraryInfo()
}

export async function removeLibrarySource(raw: unknown): Promise<{ info: LibraryInfo; removedBooks: string[] }> {
  const dir = normalizeInput(raw)
  if (samePath(dir, NOVEL_LIBRARY_DIR)) throw new Error('默认书库目录不能移除')

  await withStateLock(async () => {
    const state = await readState()
    state.sources = state.sources.filter((item) => !samePath(item, dir))
    state.excluded = state.excluded.filter((item) => !isInside(splitExclusion(item).base, dir))
    await writeState(state)
  })

  const removedBooks: string[] = []
  const books = await updateBooks((items) => {
    for (const book of items) {
      if (book.source === 'scan' && book.filePath && isInside(book.filePath, dir)) removedBooks.push(book.id)
    }
    return items.filter((book) => !removedBooks.includes(book.id))
  })
  return { info: await toInfo(await readState(), books), removedBooks }
}

export async function excludeScanPath(filePath: string, archiveEntry?: string): Promise<void> {
  const key = exclusionKeyOf(filePath, archiveEntry)
  await withStateLock(async () => {
    const state = await readState()
    if (!state.excluded.includes(key)) {
      state.excluded.push(key)
      await writeState(state)
    }
  })
}

/** Excludes many scan books in one write, used by the bulk shelf clear. */
export async function excludeScanPaths(
  items: Array<{ filePath: string; archiveEntry?: string }>
): Promise<number> {
  if (!items.length) return 0
  return withStateLock(async () => {
    const state = await readState()
    const seen = new Set(state.excluded)
    let added = 0
    for (const item of items) {
      const key = exclusionKeyOf(item.filePath, item.archiveEntry)
      if (seen.has(key)) continue
      seen.add(key)
      state.excluded.push(key)
      added += 1
    }
    if (added) await writeState(state)
    return added
  })
}

/** Entries of one archive for excluded-list checks; null when it cannot be read. */
async function archiveEntryNames(filePath: string): Promise<Set<string> | null> {
  const kind = archiveKindOf(filePath)
  if (!kind) return null
  try {
    const reader = await openArchive(await fs.readFile(filePath), kind)
    return new Set((await reader.list()).map((novel) => novel.entry))
  } catch {
    return null
  }
}

/** Removed-but-restorable scan books, for selective restore in the UI. */
export async function listExcluded(): Promise<ExcludedBook[]> {
  const state = await readState()
  const items = state.excluded.map((key) => ({ key, ...splitExclusion(key) }))
  const archivePaths = [...new Set(items.filter((item) => item.entry).map((item) => item.base))]
  const archiveEntries = new Map<string, Set<string> | null>()
  await mapLimit(archivePaths, 4, async (base) => {
    archiveEntries.set(base, await archiveEntryNames(base))
  })

  return mapLimit(items, 16, async ({ key, base, entry }) => {
    let exists = false
    try {
      exists = (await fs.stat(base)).isFile()
    } catch {
      exists = false
    }
    // An unreadable archive keeps the file-existence answer: its entries may still be there.
    if (entry) {
      const listed = archiveEntries.get(base)
      if (listed) exists = listed.has(entry)
    }
    const parsed = parseFileName(path.basename(entry ?? base))
    return { path: key, title: parsed.title, author: parsed.author, exists }
  })
}

/** Removes the given paths from the exclusion list; a rescan brings them back. */
export async function restoreExcluded(rawPaths: unknown): Promise<number> {
  const targets = Array.isArray(rawPaths)
    ? rawPaths
        .filter((item): item is string => typeof item === 'string' && !!item.trim())
        .map((item) => normalizeExclusion(item))
    : []
  if (!targets.length) throw new Error('请选择要恢复的书籍')
  return withStateLock(async () => {
    const state = await readState()
    const keys = new Set(targets)
    const before = state.excluded.length
    state.excluded = state.excluded.filter((item) => !keys.has(item))
    const restored = before - state.excluded.length
    if (restored) await writeState(state)
    return restored
  })
}

// ---------------------------------------------------------------------------------------
// Scanning
// ---------------------------------------------------------------------------------------

export class ScanCancelled extends Error {
  constructor() {
    super('扫描已取消')
    this.name = 'ScanCancelled'
  }
}

interface WalkHooks {
  isCancelled?: () => boolean
  onFound?: (count: number) => void
}

async function walkBookFiles(root: string, out: string[], hooks: WalkHooks = {}, depth = 0): Promise<void> {
  if (depth > MAX_DEPTH || out.length >= MAX_SCAN_FILES) return
  if (hooks.isCancelled?.()) throw new ScanCancelled()
  let entries
  try {
    entries = await fs.readdir(root, { withFileTypes: true })
  } catch {
    return
  }
  entries.sort((a, b) => a.name.localeCompare(b.name))
  for (const entry of entries) {
    if (out.length >= MAX_SCAN_FILES) return
    if (hooks.isCancelled?.()) throw new ScanCancelled()
    if (entry.isSymbolicLink()) continue
    const abs = path.join(root, entry.name)
    if (entry.isDirectory()) {
      if (entry.name.startsWith('.') || SKIP_DIRS.has(entry.name)) continue
      // Never ingest the app's own data dirs (the default library is the exception).
      if (isInside(abs, NOVEL_DIR) && !isInside(abs, NOVEL_LIBRARY_DIR)) continue
      await walkBookFiles(abs, out, hooks, depth + 1)
    } else if (entry.isFile() && /\.(txt|epub|pdf|mobi|docx|doc|chm|zip|rar)$/i.test(entry.name)) {
      out.push(abs)
      hooks.onFound?.(out.length)
    }
  }
}

async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(items.length)
  let cursor = 0
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (cursor < items.length) {
      const index = cursor++
      results[index] = await fn(items[index])
    }
  })
  await Promise.all(workers)
  return results
}

export interface ScanOptions {
  onlyPath?: string
  isCancelled?: () => boolean
  onProgress?: (progress: ScanProgress) => void
}

export async function scanLibrary(options: ScanOptions | string = {}): Promise<ScanResult> {
  const opts: ScanOptions = typeof options === 'string' ? { onlyPath: options } : options
  const { onlyPath, isCancelled, onProgress } = opts
  const progress: ScanProgress = {
    phase: 'walking',
    processed: 0,
    total: 0,
    added: 0,
    updated: 0,
    removed: 0,
    unchanged: 0,
    skipped: 0,
    truncated: false,
    fileLimit: MAX_SCAN_FILES,
  }
  const check = () => {
    if (isCancelled?.()) throw new ScanCancelled()
  }
  const report = () => onProgress?.({ ...progress })
  const skippedItems: ScanSkipItem[] = []
  const noteSkip = (filePath: string, reason: string) => {
    progress.skipped += 1
    if (skippedItems.length < MAX_SKIPPED_ITEMS) skippedItems.push({ path: filePath, reason })
  }

  const state = await readState()
  let targets = state.sources
  if (onlyPath) {
    const dir = normalizeInput(onlyPath)
    if (!state.sources.some((item) => samePath(item, dir))) throw new Error('请先把该目录添加到书库')
    targets = [dir]
  }

  report()
  const found: { filePath: string; source: string }[] = []
  for (const source of targets) {
    const files: string[] = []
    await walkBookFiles(source, files, {
      isCancelled,
      onFound: (count) => {
        progress.processed = found.length + count
        if (progress.processed % 200 === 0) report()
      },
    })
    for (const filePath of files) found.push({ filePath, source })
    report()
  }
  progress.truncated = found.length >= MAX_SCAN_FILES
  progress.phase = 'analyzing'
  progress.processed = 0
  progress.total = found.length
  report()
  check()

  const existing = new Map(
    (await listIndexedBooks())
      .filter((book) => book.source === 'scan' && book.filePath)
      .map((book) => [book.id, book] as const)
  )

  const seen = new Set<string>()
  // Archives whose entry list was read successfully; a record pointing to one of
  // them but missing from `seen` was deleted inside the archive and must go too.
  const listedArchives = new Set<string>()
  const touched: BookSummary[] = []

  interface FoundNovel {
    id: string
    filePath: string
    archiveEntry?: string
    format: Extract<BookFormat, 'txt' | 'epub' | 'pdf' | 'mobi' | 'docx' | 'doc' | 'chm'>
    size: number
    mtime: string
    relPath: string
  }

  const scanNovel = async (unit: FoundNovel, reader?: ArchiveReader) => {
    if (seen.has(unit.id)) return
    seen.add(unit.id)

    const prev = existing.get(unit.id)
    const excluded = !prev && state.excluded.includes(exclusionKeyOf(unit.filePath, unit.archiveEntry))
    if (excluded) return

    // Version stamp mismatch → one re-analysis per book (repairs records written by
    // older builds). A current-version record with a flat chapter count is real
    // content, not a decode failure, so it must not be re-parsed on every scan.
    const staleAnalysis = !!prev && prev.analysisVersion !== ANALYSIS_VERSION
    if (
      prev &&
      !staleAnalysis &&
      prev.fileSize === unit.size &&
      prev.updatedAt === unit.mtime
    ) {
      // EPUB/PDF/MOBI titles come from metadata inside the file; a filename must not
      // override them.
      if (unit.format !== 'txt' || unit.archiveEntry) {
        progress.unchanged += 1
        return
      }
      // Plain txt: file did not change, but re-scanning should still pick up title/author fixes.
      const parsed = parseFileName(path.basename(unit.filePath))
      const author = parsed.author || prev.author
      if (prev.title !== parsed.title || prev.author !== author) {
        touched.push({ ...prev, title: parsed.title, author })
        progress.updated += 1
      } else {
        progress.unchanged += 1
      }
      return
    }

    try {
      const analysis =
        reader && unit.archiveEntry
          ? await analyseBuffer(await reader.read(unit.archiveEntry), unit.archiveEntry)
          : await analyseTextFile(unit.filePath)
      const next: BookSummary = {
        id: unit.id,
        title: analysis.title,
        author: analysis.author,
        source: 'scan',
        filePath: unit.filePath,
        archivePath: unit.archiveEntry ? unit.filePath : undefined,
        archiveEntry: unit.archiveEntry,
        format: unit.format,
        relPath: unit.relPath,
        fileSize: unit.size,
        charCount: analysis.charCount,
        chapterCount: analysis.chapterCount,
        analysisVersion: ANALYSIS_VERSION,
        addedAt: prev?.addedAt || new Date().toISOString(),
        updatedAt: unit.mtime,
      }
      touched.push(next)
      if (!prev) {
        progress.added += 1
      } else if (
        prev.title !== next.title ||
        prev.author !== next.author ||
        prev.charCount !== next.charCount ||
        prev.chapterCount !== next.chapterCount ||
        prev.fileSize !== next.fileSize
      ) {
        progress.updated += 1
      } else {
        // Only the stored mtime/analysis stamp moved: the book itself is unchanged,
        // so a re-parsed but identical file must not surface as an update.
        progress.unchanged += 1
      }
    } catch (err) {
      const label = unit.archiveEntry ? `${unit.filePath} › ${unit.archiveEntry}` : unit.filePath
      noteSkip(label, `解析失败：${((err as Error).message || '格式不支持或文件已损坏').slice(0, 120)}`)
    }
  }

  // Concurrency 2 keeps library scans responsive, but PDF/zip parsing reads whole
  // files into memory: files above PARALLEL_FILE_SIZE are queued through a shared
  // lock so at most one big parse is in flight at a time.
  await mapLimit(found, 2, async ({ filePath, source }) => {
    check()
    progress.current = filePath
    try {
      let stat
      try {
        stat = await fs.stat(filePath)
      } catch {
        noteSkip(filePath, '读取失败（文件可能已被删除）')
        return
      }
      if (!stat.isFile()) {
        noteSkip(filePath, '不是常规文件')
        return
      }
      if (stat.size === 0) {
        noteSkip(filePath, '空文件')
        return
      }
      const sizeLimit = sizeLimitOf(filePath)
      if (stat.size > sizeLimit) {
        noteSkip(filePath, `超过 ${formatSizeLimit(sizeLimit)} 单文件上限`)
        return
      }
      const fileSize = stat.size
      const mtime = new Date(stat.mtimeMs).toISOString()
      const archiveKind = archiveKindOf(filePath)

      const run = async (): Promise<void> => {
        if (!archiveKind) {
          await scanNovel({
            id: scanBookId(filePath),
            filePath,
            format: formatOfName(filePath),
            size: fileSize,
            mtime,
            relPath: path.relative(source, filePath) || path.basename(filePath),
          })
          return
        }

        let reader: ArchiveReader
        let novels
        try {
          reader = await openArchive(await fs.readFile(filePath), archiveKind)
          novels = await reader.list()
        } catch {
          noteSkip(filePath, '压缩包无法打开（可能已损坏）')
          return
        }
        // A truncated listing cannot tell deleted entries from unlisted ones.
        if (novels.length < MAX_NOVELS) listedArchives.add(pathKey(filePath))
        if (!novels.length) {
          noteSkip(filePath, '压缩包内没有可导入的小说')
          return
        }
        const archiveRel = path.relative(source, filePath) || path.basename(filePath)
        for (const novel of novels) {
          check()
          await scanNovel(
            {
              id: scanBookId(`${filePath}${EXCLUSION_SEP}${novel.entry}`),
              filePath,
              archiveEntry: novel.entry,
              format: novel.format,
              size: novel.size,
              mtime,
              relPath: flattenArchiveRelPath(`${archiveRel}/${novel.entry}`, filePath),
            },
            reader
          )
        }
      }

      if (fileSize > PARALLEL_FILE_SIZE) await withHeavyLock(run)
      else await run()
    } finally {
      progress.processed += 1
      report()
    }
  })

  // Records whose source vanished from a scanned directory leave the shelf (adding a
  // directory later re-discovers them). An entry deleted inside an archive that was
  // listed successfully also leaves; records of unreadable archives stay put.
  const stale: string[] = []
  for (const book of existing.values()) {
    check()
    if (!book.filePath) continue
    if (!targets.some((target) => isInside(book.filePath as string, target))) continue
    if (seen.has(book.id)) continue
    if (book.archiveEntry && listedArchives.has(pathKey(book.filePath))) {
      stale.push(book.id)
      continue
    }
    if (await fs.stat(book.filePath).then((stat) => stat.isFile(), () => false)) continue
    stale.push(book.id)
  }

  check()
  progress.removed = stale.length
  const touchedIds = new Set(touched.map((book) => book.id))
  const staleIds = new Set(stale)
  const books = await updateBooks((items) => [
    ...touched,
    ...items.filter((book) => !touchedIds.has(book.id) && !staleIds.has(book.id)),
  ])

  return {
    added: progress.added,
    updated: progress.updated,
    removed: stale.length,
    unchanged: progress.unchanged,
    skipped: progress.skipped,
    skippedItems,
    sources: (await toInfo(state, books)).sources,
  }
}
