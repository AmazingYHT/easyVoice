import fs from 'fs/promises'
import path from 'path'
import { NOVEL_DIR, NOVEL_LIBRARY_DIR } from '../config'
import { analyseTextFile, listBooks, parseFileName, scanBookId, updateBooks } from './storage'
import type { BookSummary, LibraryInfo, LibrarySource, ScanResult } from './types'

const LIBRARY_STATE = path.join(NOVEL_DIR, 'library.json')
const MAX_FILE_SIZE = 50 * 1024 * 1024
const MAX_FILES = 5000
const MAX_DEPTH = 8
const SKIP_DIRS = new Set(['node_modules', '.git', '.svn', '__pycache__', 'audio', '.cache'])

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
    state = { sources: sources.map((item) => path.resolve(item)), excluded: excluded.map((item) => path.resolve(item)) }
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
  return toInfo(await readState(), await listBooks())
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
    state.excluded = state.excluded.filter((item) => !isInside(item, dir))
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

export async function excludeScanPath(filePath: string): Promise<void> {
  await withStateLock(async () => {
    const state = await readState()
    if (!state.excluded.some((item) => samePath(item, filePath))) {
      state.excluded.push(path.resolve(filePath))
      await writeState(state)
    }
  })
}

export async function clearExcluded(): Promise<number> {
  return withStateLock(async () => {
    const state = await readState()
    const count = state.excluded.length
    state.excluded = []
    await writeState(state)
    return count
  })
}

// ---------------------------------------------------------------------------------------
// Scanning
// ---------------------------------------------------------------------------------------

async function walkTxtFiles(root: string, out: string[], depth = 0): Promise<void> {
  if (depth > MAX_DEPTH || out.length >= MAX_FILES) return
  let entries
  try {
    entries = await fs.readdir(root, { withFileTypes: true })
  } catch {
    return
  }
  entries.sort((a, b) => a.name.localeCompare(b.name))
  for (const entry of entries) {
    if (out.length >= MAX_FILES) return
    if (entry.isSymbolicLink()) continue
    const abs = path.join(root, entry.name)
    if (entry.isDirectory()) {
      if (entry.name.startsWith('.') || SKIP_DIRS.has(entry.name)) continue
      // Never ingest the app's own data dirs (the default library is the exception).
      if (isInside(abs, NOVEL_DIR) && !isInside(abs, NOVEL_LIBRARY_DIR)) continue
      await walkTxtFiles(abs, out, depth + 1)
    } else if (entry.isFile() && /\.txt$/i.test(entry.name)) {
      out.push(abs)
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

export async function scanLibrary(onlyPath?: string): Promise<ScanResult> {
  const state = await readState()
  let targets = state.sources
  if (onlyPath) {
    const dir = normalizeInput(onlyPath)
    if (!state.sources.some((item) => samePath(item, dir))) throw new Error('请先把该目录添加到书库')
    targets = [dir]
  }

  const found: { filePath: string; source: string }[] = []
  for (const source of targets) {
    const files: string[] = []
    await walkTxtFiles(source, files)
    for (const filePath of files) found.push({ filePath, source })
  }

  const existing = new Map(
    (await listBooks())
      .filter((book) => book.source === 'scan' && book.filePath)
      .map((book) => [book.id, book] as const)
  )

  let added = 0
  let updated = 0
  let unchanged = 0
  let skipped = 0
  const seen = new Set<string>()
  const touched: BookSummary[] = []

  await mapLimit(found, 4, async ({ filePath, source }) => {
    let stat
    try {
      stat = await fs.stat(filePath)
    } catch {
      return
    }
    if (!stat.isFile()) return
    const id = scanBookId(filePath)
    if (seen.has(id)) return
    seen.add(id)

    const prev = existing.get(id)
    const excluded = !prev && state.excluded.some((item) => samePath(item, filePath))
    if (excluded) return
    if (stat.size === 0 || stat.size > MAX_FILE_SIZE) {
      skipped += 1
      return
    }

    const mtime = new Date(stat.mtimeMs).toISOString()
    if (prev && prev.fileSize === stat.size && prev.updatedAt === mtime) {
      // File did not change, but re-scanning should still pick up title/author fixes.
      const parsed = parseFileName(path.basename(filePath))
      const author = parsed.author || prev.author
      if (prev.title !== parsed.title || prev.author !== author) {
        touched.push({ ...prev, title: parsed.title, author })
        updated += 1
      } else {
        unchanged += 1
      }
      return
    }

    try {
      const analysis = await analyseTextFile(filePath)
      touched.push({
        id,
        title: analysis.title,
        author: analysis.author,
        source: 'scan',
        filePath,
        relPath: path.relative(source, filePath) || path.basename(filePath),
        fileSize: stat.size,
        charCount: analysis.charCount,
        chapterCount: analysis.chapterCount,
        addedAt: prev?.addedAt || new Date().toISOString(),
        updatedAt: mtime,
      })
      if (prev) updated += 1
      else added += 1
    } catch {
      skipped += 1
    }
  })

  // Records whose file vanished from a scanned directory leave the shelf (adding a
  // directory later re-discovers them).
  const stale: string[] = []
  for (const book of existing.values()) {
    if (!book.filePath) continue
    if (!targets.some((target) => isInside(book.filePath as string, target))) continue
    if (seen.has(book.id)) continue
    if (await dirExists(book.filePath)) continue
    stale.push(book.id)
  }

  const touchedIds = new Set(touched.map((book) => book.id))
  const staleIds = new Set(stale)
  const books = await updateBooks((items) => [
    ...touched,
    ...items.filter((book) => !touchedIds.has(book.id) && !staleIds.has(book.id)),
  ])

  return {
    added,
    updated,
    removed: stale.length,
    unchanged,
    skipped,
    sources: (await toInfo(state, books)).sources,
  }
}
