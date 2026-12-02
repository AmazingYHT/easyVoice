import fs from 'fs/promises'
import path from 'path'
import crypto from 'crypto'
import { NOVEL_DIR, NOVEL_LIBRARY_DIR, NOVEL_OUTPUT_DIR } from '../config'
import { cleanNovelText, splitChapters } from './chapter'
import type { BookDetail, BookSummary, ChapterMeta } from './types'

export const NOVEL_BOOKS_DIR = path.join(NOVEL_DIR, 'books')
export const NOVEL_JOBS_DIR = path.join(NOVEL_DIR, 'jobs')
const BOOKS_INDEX = path.join(NOVEL_DIR, 'books.json')

/** Serialize index mutations so a scan and an import cannot drop each other. */
let indexLock: Promise<unknown> = Promise.resolve()
export function withIndexLock<T>(fn: () => Promise<T>): Promise<T> {
  const run = indexLock.then(fn, fn)
  indexLock = run.then(
    () => undefined,
    () => undefined
  )
  return run
}

export async function initNovelStorage(): Promise<void> {
  await fs.mkdir(NOVEL_BOOKS_DIR, { recursive: true })
  await fs.mkdir(NOVEL_JOBS_DIR, { recursive: true })
  await fs.mkdir(NOVEL_LIBRARY_DIR, { recursive: true })
  await fs.mkdir(NOVEL_OUTPUT_DIR, { recursive: true })
}

// ---------------------------------------------------------------------------------------
// Text decoding / metadata
// ---------------------------------------------------------------------------------------

export function decodeTextBuffer(buffer: Buffer): string {
  const bytes =
    buffer.length >= 3 && buffer[0] === 0xef && buffer[1] === 0xbb && buffer[2] === 0xbf
      ? buffer.subarray(3)
      : buffer
  for (const encoding of ['utf-8', 'gb18030'] as const) {
    try {
      return new TextDecoder(encoding, { fatal: true }).decode(bytes)
    } catch {
      // try the next encoding
    }
  }
  return new TextDecoder('utf-8').decode(bytes)
}

function guessAuthor(text: string): string | undefined {
  const head = text.slice(0, 4000)
  const match = head.match(/(?:作\s*者|作者)\s*[:：]\s*([^\r\n]{1,30})/)
  return match ? match[1].trim() : undefined
}

/** Handles `《书名》…`, `书名（作者）` and `作者：X` filename styles. */
export function parseFileName(fileName: string): { title: string; author?: string } {
  const base = fileName.replace(/\.txt$/i, '').trim()
  const bookMark = base.match(/《([^》]{1,80})》/)
  const authorMark = base.match(/作\s*者\s*[:：]\s*([^\s（()]{1,20})/)
  let title = bookMark ? bookMark[1].trim() : base
  let author = authorMark ? authorMark[1].trim() : undefined
  if (!bookMark) {
    const paren = title.match(/^(.+?)\s*[（(]([^）)]{1,20})[）)]$/)
    if (paren) {
      title = paren[1]
      author = author || paren[2]
    }
  }
  title = title.replace(/^《/, '').replace(/》$/, '').trim()
  return { title: title || '未命名', author }
}

export interface AnalysedText {
  title: string
  author?: string
  charCount: number
  chapterCount: number
}

export async function analyseTextFile(filePath: string): Promise<AnalysedText> {
  const buffer = await fs.readFile(filePath)
  const text = cleanNovelText(decodeTextBuffer(buffer))
  const base = parseFileName(path.basename(filePath))
  return {
    title: base.title,
    author: guessAuthor(text) || base.author,
    charCount: text.length,
    chapterCount: splitChapters(text).length,
  }
}

export function scanBookId(filePath: string): string {
  return `s${crypto.createHash('sha1').update(filePath).digest('hex').slice(0, 12)}`
}

// ---------------------------------------------------------------------------------------
// Index
// ---------------------------------------------------------------------------------------

function normalizeBook(raw: Partial<BookSummary> & { id?: string; createdAt?: string }): BookSummary | null {
  if (!raw || typeof raw.id !== 'string') return null
  const now = new Date().toISOString()
  return {
    id: raw.id,
    title: typeof raw.title === 'string' && raw.title.trim() ? raw.title : '未命名',
    author: typeof raw.author === 'string' ? raw.author : undefined,
    source: raw.source === 'scan' ? 'scan' : 'upload',
    filePath: typeof raw.filePath === 'string' ? raw.filePath : undefined,
    relPath: typeof raw.relPath === 'string' ? raw.relPath : undefined,
    fileSize: Number(raw.fileSize) || 0,
    charCount: Number(raw.charCount) || 0,
    chapterCount: Number(raw.chapterCount) || 0,
    addedAt: raw.addedAt || raw.createdAt || now,
    updatedAt: raw.updatedAt || now,
  }
}

async function readIndex(): Promise<BookSummary[]> {
  try {
    const parsed = JSON.parse(await fs.readFile(BOOKS_INDEX, 'utf8'))
    if (!Array.isArray(parsed)) return []
    return parsed.map(normalizeBook).filter((book): book is BookSummary => !!book)
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return []
    throw err
  }
}

async function writeIndex(items: BookSummary[]): Promise<void> {
  await fs.writeFile(BOOKS_INDEX, JSON.stringify(items, null, 2), 'utf8')
}

export async function updateBooks(updater: (books: BookSummary[]) => BookSummary[]): Promise<BookSummary[]> {
  return withIndexLock(async () => {
    const books = updater(await readIndex())
    await writeIndex(books)
    return books
  })
}

function bookDir(bookId: string): string {
  const root = path.resolve(NOVEL_BOOKS_DIR)
  const dir = path.resolve(root, bookId)
  if (dir !== root && !dir.startsWith(root + path.sep)) throw new Error('非法的书籍 ID')
  return dir
}

function sourceFile(book: BookSummary): string {
  if (book.source === 'scan' && book.filePath) return book.filePath
  return path.join(bookDir(book.id), 'source.txt')
}

// ---------------------------------------------------------------------------------------
// Content (decoded text + chapter offsets), cached per book
// ---------------------------------------------------------------------------------------

interface CachedContent {
  key: string
  text: string
  chapters: ChapterMeta[]
}

const contentCache = new Map<string, CachedContent>()
const CONTENT_CACHE_LIMIT = 4

async function getContent(book: BookSummary): Promise<CachedContent> {
  const key = `${book.fileSize}:${book.updatedAt}`
  const hit = contentCache.get(book.id)
  if (hit && hit.key === key) return hit

  const text = cleanNovelText(decodeTextBuffer(await fs.readFile(sourceFile(book))))
  const entry: CachedContent = { key, text, chapters: splitChapters(text) }
  contentCache.delete(book.id)
  contentCache.set(book.id, entry)
  while (contentCache.size > CONTENT_CACHE_LIMIT) {
    const oldest = contentCache.keys().next().value
    if (oldest === undefined) break
    contentCache.delete(oldest)
  }
  return entry
}

async function findBook(bookId: string): Promise<BookSummary> {
  const book = (await readIndex()).find((item) => item.id === bookId)
  if (!book) throw Object.assign(new Error('书籍不存在'), { code: 'ENOENT' })
  return book
}

// ---------------------------------------------------------------------------------------
// Public book API
// ---------------------------------------------------------------------------------------

export async function listBooks(): Promise<BookSummary[]> {
  return readIndex()
}

export async function readBook(bookId: string): Promise<BookDetail> {
  const book = await findBook(bookId)
  const { chapters } = await getContent(book)
  return { ...book, chapters }
}

export async function readChapter(
  bookId: string,
  index: number
): Promise<{ index: number; title: string; content: string; chars: number }> {
  const book = await findBook(bookId)
  const { chapters, text } = await getContent(book)
  const chapter = chapters[index]
  if (!chapter) throw new Error('章节不存在')
  return {
    index,
    title: chapter.title,
    content: text.slice(chapter.start, chapter.end).trim(),
    chars: chapter.chars,
  }
}

export async function createBook(
  title: string,
  rawText: string,
  customChars: string[] = []
): Promise<BookDetail> {
  const text = cleanNovelText(rawText, customChars)
  if (!text) throw new Error('文本内容为空')

  const chapters = splitChapters(text)
  const now = new Date().toISOString()
  const cleanTitle = (title || '').trim().replace(/^《/, '').replace(/》$/, '')
  const book: BookSummary = {
    id: `b${Date.now().toString(36)}${crypto.randomBytes(4).toString('hex')}`,
    title: cleanTitle || `未命名文本 ${new Date().toLocaleString('zh-CN')}`,
    author: guessAuthor(text),
    source: 'upload',
    fileSize: Buffer.byteLength(text, 'utf8'),
    charCount: text.length,
    chapterCount: chapters.length,
    addedAt: now,
    updatedAt: now,
  }

  const dir = bookDir(book.id)
  await fs.mkdir(dir, { recursive: true })
  await fs.writeFile(path.join(dir, 'source.txt'), text, 'utf8')
  await updateBooks((books) => [book, ...books])
  return { ...book, chapters }
}

/** Removes the shelf record; for uploaded books the stored copy is deleted too. */
export async function deleteBook(bookId: string): Promise<void> {
  await updateBooks((books) => books.filter((item) => item.id !== bookId))
  await fs.rm(bookDir(bookId), { recursive: true, force: true })
  contentCache.delete(bookId)
}
