import fs from 'fs/promises'
import path from 'path'
import crypto from 'crypto'
import { NOVEL_DIR, NOVEL_LIBRARY_DIR, NOVEL_OUTPUT_DIR } from '../config'
import { cleanNovelText, splitChapters } from './chapter'
import { archiveKindOf, readArchiveNovel } from './archive'
import { extractEpubFile, extractEpubText } from './epub'
import { extractMobiText } from './mobi'
import { extractPdfText } from './pdf'
import { extractWordFile, extractWordText, looksLikeWordFile } from './word'
import { extractChmFile, extractChmText, looksLikeChmFile } from './chm'
import type { BookDetail, BookFormat, BookSummary, ChapterMeta } from './types'

export const NOVEL_BOOKS_DIR = path.join(NOVEL_DIR, 'books')
export const NOVEL_JOBS_DIR = path.join(NOVEL_DIR, 'jobs')
const BOOKS_INDEX = path.join(NOVEL_DIR, 'books.json')

/** Bump when title/chapter extraction changes; a scan re-analyses older records. */
export const ANALYSIS_VERSION = 4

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
  // Byte-order marks win outright.
  if (buffer.length >= 3 && buffer[0] === 0xef && buffer[1] === 0xbb && buffer[2] === 0xbf) {
    return new TextDecoder('utf-8').decode(buffer.subarray(3))
  }
  if (buffer.length >= 2 && buffer[0] === 0xff && buffer[1] === 0xfe) {
    return new TextDecoder('utf-16le').decode(buffer.subarray(2))
  }
  if (buffer.length >= 2 && buffer[0] === 0xfe && buffer[1] === 0xff) {
    return new TextDecoder('utf-16be').decode(buffer.subarray(2))
  }

  const utf8 = tryDecode(buffer, 'utf-8')
  if (utf8 !== null) return utf8

  return new TextDecoder(detectEncoding(buffer)).decode(buffer)
}

// Encoding detection only needs the head of the file: textScore looks at the first
// 50k characters, so the losing candidates are decoded from a 512KB prefix instead
// of the whole book (a 50MB GBK novel would otherwise be decoded four times over).
const ENCODING_PROBE_BYTES = 512 * 1024

function detectEncoding(buffer: Buffer): 'utf-8' | 'gb18030' | 'utf-16le' | 'utf-16be' {
  const probe = buffer.length > ENCODING_PROBE_BYTES ? buffer.subarray(0, ENCODING_PROBE_BYTES) : buffer
  let best: 'utf-8' | 'gb18030' | 'utf-16le' | 'utf-16be' = 'utf-8'
  let bestScore = -Infinity
  const consider = (encoding: typeof best, candidate: string): void => {
    const score = textScore(candidate)
    if (score > bestScore) {
      best = encoding
      bestScore = score
    }
  }
  // GB18030 accepts almost any byte pair, so UTF-16 input would otherwise turn into
  // NUL-riddled mojibake and the chapter splitter would see a single "全文" chapter.
  for (const encoding of ['gb18030', 'utf-16le', 'utf-16be'] as const) {
    if (encoding !== 'gb18030' && buffer.length % 2 !== 0) continue
    consider(encoding, new TextDecoder(encoding).decode(probe))
  }
  consider('utf-8', new TextDecoder('utf-8').decode(probe))
  return best
}

function tryDecode(buffer: Buffer, encoding: string): string | null {
  try {
    return new TextDecoder(encoding, { fatal: true }).decode(buffer)
  } catch {
    return null
  }
}

/** Chinese frequent characters; real novel text is dominated by them. */
const FREQUENT_HANZI = new Set(
  '的一是在不了有和人这中大为上个国我以要他时来用们生到作地于出就分对成会可主发年动同工也能下过子说产种面而方后多定行学法所民得经十三之进着等部度家电力里如水化高自二理起小物现实加量都两体制机当使点从业本去把性好应开它合还因由其些然前外天政四日那社义事平形相全表间样与关各重新线内数正心反你明看原又么利比或但质气第向道命此变条只没结解问意建月公无系军很情者最立代想已通并提直题党程展五果料象员革位入常文总次品式活设及管特件长求老头基资边流路级少图山统接知较将组见计别她手角期根论运农指几九区强放决西被干做必战先回则任取据处理世车价济报步海言论真给级数与门即保治北造百规热领七海口东导器压志金增争阶油思术极交受联什认六共权收证改清己美再采转更单风切打白教速花带安场身例务具万每目至达走积示议声斗完类八离华名确才科张信马节话米整空元况今集温传土许群广石记需段研界拉林律叫且究观越织装影算低持音众书布复容儿须际商非验连断深难近矿千周委素技备半办青省列习响约支般史感劳便团往酸历市克何除消构府称太准精值号率族维划选标写存候毛亲快效斯院查江型眼王按格养易置派层片始却专状育厂京识适属圆包火住调满县局照参红细引听该铁价严龙飞'
)

/** Readability score over a sample: frequent hanzi and punctuation score high, mojibake low. */
function textScore(text: string): number {
  const sample = text.slice(0, 50000)
  if (!sample) return 0
  let score = 0
  for (const char of sample) {
    const code = char.codePointAt(0) as number
    if (code === 0x0a || code === 0x0d || code === 0x09) score += 0.1
    else if (code === 0xfffd || code < 0x20) score -= 5
    else if (code >= 0x20 && code <= 0x7e) score += 1
    else if (
      (code >= 0x3000 && code <= 0x303f) ||
      (code >= 0xff00 && code <= 0xffef) ||
      (code >= 0x2010 && code <= 0x206f)
    ) {
      score += 1
    } else if (FREQUENT_HANZI.has(char)) score += 2
    else if (code >= 0x4e00 && code <= 0x9fff) score += 0.2
    else score -= 1
  }
  return score / sample.length
}

function guessAuthor(text: string): string | undefined {
  const head = text.slice(0, 4000)
  const match = head.match(/(?:作\s*者|作者)\s*[:：]\s*([^\r\n]{1,30})/)
  return match ? match[1].trim() : undefined
}

/** Handles `《书名》…`, `书名（作者）` and `作者：X` filename styles. */
export function parseFileName(fileName: string): { title: string; author?: string } {
  const base = fileName.replace(/\.(txt|epub|pdf|mobi|docx|doc|chm)$/i, '').trim()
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

export function isEpubPath(filePath: string): boolean {
  return /\.epub$/i.test(filePath)
}

export type SourceFormat = 'txt' | 'epub' | 'pdf' | 'mobi' | 'docx' | 'doc' | 'chm'

/** Content format of a book file (archives are containers, not book formats). */
export function formatOfName(fileName: string): SourceFormat {
  const ext = path.extname(fileName).toLowerCase()
  if (ext === '.epub') return 'epub'
  if (ext === '.pdf') return 'pdf'
  if (ext === '.mobi') return 'mobi'
  if (ext === '.docx') return 'docx'
  if (ext === '.doc') return 'doc'
  if (ext === '.chm') return 'chm'
  return 'txt'
}

export interface ExtractedBook {
  text: string
  title?: string
  author?: string
}

/** Decoded plain text (and embedded metadata) of any supported book file. */
export async function extractBookText(buffer: Buffer, fileName: string): Promise<ExtractedBook> {
  switch (formatOfName(fileName)) {
    case 'epub': {
      const epub = await extractEpubText(buffer)
      return { text: epub.text, title: epub.title, author: epub.author }
    }
    case 'pdf':
      return extractPdfText(buffer)
    case 'mobi':
      return extractMobiText(buffer)
    case 'docx':
    case 'doc':
      // Chinese novel sites often ship plain text or HTML renamed to .doc; only real
      // Word binaries (OLE2 or zip) go through the Word parser.
      if (!looksLikeWordFile(buffer)) return { text: decodeTextBuffer(buffer) }
      return extractWordText(buffer)
    case 'chm':
      // Fake .chm files are plain text; only real ITSF containers go to the CHM reader.
      if (!looksLikeChmFile(buffer)) return { text: decodeTextBuffer(buffer) }
      return extractChmText(buffer)
    default:
      return { text: decodeTextBuffer(buffer) }
  }
}

/** Raw text of a source file, flattened from its container format. */
async function sourceTextOf(buffer: Buffer, fileName: string): Promise<string> {
  return (await extractBookText(buffer, fileName)).text
}

function analyseExtracted(extracted: ExtractedBook, fileName: string): AnalysedText {
  const base = parseFileName(path.basename(fileName))
  const text = cleanNovelText(extracted.text)
  const title = extracted.title?.trim() || base.title
  const author = extracted.author?.trim() || guessAuthor(text) || base.author
  return {
    title,
    author,
    charCount: text.length,
    chapterCount: splitChapters(text).length,
  }
}

/** Analyse decoded novel text from a buffer; used for plain files and archive entries. */
export async function analyseBuffer(buffer: Buffer, fileName: string): Promise<AnalysedText> {
  return analyseExtracted(await extractBookText(buffer, fileName), fileName)
}

/** EPUB/DOCX/CHM are read with positional file reads, so huge illustrated books stay cheap. */
export async function analyseTextFile(filePath: string): Promise<AnalysedText> {
  if (isEpubPath(filePath)) {
    const epub = await extractEpubFile(filePath)
    return analyseExtracted({ text: epub.text, title: epub.title, author: epub.author }, filePath)
  }
  if (/\.docx$/i.test(filePath)) {
    const word = await extractWordFile(filePath)
    return analyseExtracted({ text: word.text, title: word.title, author: word.author }, filePath)
  }
  if (/\.chm$/i.test(filePath)) {
    const chm = await extractChmFile(filePath)
    return analyseExtracted({ text: chm.text, title: chm.title }, filePath)
  }
  return analyseBuffer(await fs.readFile(filePath), filePath)
}

export function scanBookId(filePath: string): string {
  return `s${crypto.createHash('sha1').update(filePath).digest('hex').slice(0, 12)}`
}

// ---------------------------------------------------------------------------------------
// Index
// ---------------------------------------------------------------------------------------

function normalizeFormat(raw: Partial<BookSummary>): BookFormat {
  const value = raw.format
  if (
    value === 'txt' ||
    value === 'epub' ||
    value === 'pdf' ||
    value === 'mobi' ||
    value === 'docx' ||
    value === 'doc' ||
    value === 'chm' ||
    value === 'zip' ||
    value === 'rar'
  ) {
    return value
  }
  const name = raw.archiveEntry || raw.filePath || ''
  if (/\.epub$/i.test(name)) return 'epub'
  if (/\.pdf$/i.test(name)) return 'pdf'
  if (/\.mobi$/i.test(name)) return 'mobi'
  if (/\.docx$/i.test(name)) return 'docx'
  if (/\.doc$/i.test(name)) return 'doc'
  if (/\.chm$/i.test(name)) return 'chm'
  if (/\.zip$/i.test(name)) return 'zip'
  if (/\.rar$/i.test(name)) return 'rar'
  return 'txt'
}

/**
 * Archive books are listed flat under their archive card: inner folders of a
 * zip/rar never become shelf folders (`a.zip/卷1/b.txt` -> `a.zip/b.txt`).
 */
export function flattenArchiveRelPath(relPath: string, archivePath?: string): string {
  if (!archivePath) return relPath
  const parts = relPath.split(/[\\/]/).filter(Boolean)
  if (parts.length < 2) return relPath
  const archiveName = path.basename(archivePath).toLowerCase()
  const index = parts.findIndex((part) => part.toLowerCase() === archiveName)
  if (index < 0 || index === parts.length - 1) return relPath
  return [...parts.slice(0, index + 1), parts[parts.length - 1]].join('/')
}

function normalizeBook(raw: Partial<BookSummary> & { id?: string; createdAt?: string }): BookSummary | null {
  if (!raw || typeof raw.id !== 'string') return null
  const now = new Date().toISOString()
  return {
    id: raw.id,
    title: typeof raw.title === 'string' && raw.title.trim() ? raw.title : '未命名',
    author: typeof raw.author === 'string' ? raw.author : undefined,
    source: raw.source === 'scan' ? 'scan' : 'upload',
    filePath: typeof raw.filePath === 'string' ? raw.filePath : undefined,
    relPath:
      typeof raw.relPath === 'string'
        ? flattenArchiveRelPath(raw.relPath, raw.archivePath ?? raw.filePath)
        : undefined,
    archivePath: typeof raw.archivePath === 'string' ? raw.archivePath : undefined,
    archiveEntry: typeof raw.archiveEntry === 'string' ? raw.archiveEntry : undefined,
    format: normalizeFormat(raw),
    fileSize: Number(raw.fileSize) || 0,
    charCount: Number(raw.charCount) || 0,
    chapterCount: Number(raw.chapterCount) || 0,
    analysisVersion: typeof raw.analysisVersion === 'number' ? raw.analysisVersion : undefined,
    addedAt: raw.addedAt || raw.createdAt || now,
    updatedAt: raw.updatedAt || now,
  }
}

/** Parsed index kept across requests; large libraries would re-parse tens of MB otherwise. */
let indexCache: { mtimeMs: number; size: number; books: BookSummary[] } | null = null

async function readIndex(): Promise<BookSummary[]> {
  try {
    const stat = await fs.stat(BOOKS_INDEX)
    if (indexCache && indexCache.mtimeMs === stat.mtimeMs && indexCache.size === stat.size) {
      return indexCache.books
    }
    const parsed = JSON.parse(await fs.readFile(BOOKS_INDEX, 'utf8'))
    const books = Array.isArray(parsed)
      ? parsed.map(normalizeBook).filter((book): book is BookSummary => !!book)
      : []
    indexCache = { mtimeMs: stat.mtimeMs, size: stat.size, books }
    return books
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return []
    throw err
  }
}

async function writeIndex(items: BookSummary[]): Promise<void> {
  await fs.writeFile(BOOKS_INDEX, JSON.stringify(items, null, 2), 'utf8')
  const stat = await fs.stat(BOOKS_INDEX)
  indexCache = { mtimeMs: stat.mtimeMs, size: stat.size, books: items }
}

/** Index snapshot without the per-book fs check; for shelf pages and library stats. */
export async function listIndexedBooks(): Promise<BookSummary[]> {
  return readIndex()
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
// Two books keep conversions warm while halving resident text memory.
const CONTENT_CACHE_LIMIT = 2
// V8 stores CJK text at ~2 bytes per character; cap the cache so two very large
// books cannot pin hundreds of MB while idle.
const CONTENT_CACHE_MAX_CHARS = 32 * 1024 * 1024

function trimContentCache(): void {
  let chars = 0
  for (const entry of contentCache.values()) chars += entry.text.length
  while (
    contentCache.size > 1 &&
    (contentCache.size > CONTENT_CACHE_LIMIT || chars > CONTENT_CACHE_MAX_CHARS)
  ) {
    const oldest = contentCache.keys().next().value
    if (oldest === undefined) break
    chars -= contentCache.get(oldest)?.text.length ?? 0
    contentCache.delete(oldest)
  }
}

async function readBookSourceText(book: BookSummary): Promise<string> {
  if (book.archivePath && book.archiveEntry) {
    const kind = archiveKindOf(book.archivePath)
    if (!kind) throw new Error('压缩包格式不支持')
    const entry = await readArchiveNovel(await fs.readFile(book.archivePath), kind, book.archiveEntry)
    return sourceTextOf(entry, book.archiveEntry)
  }
  const sourceName = book.source === 'scan' && book.filePath ? book.filePath : 'source.txt'
  if (book.source === 'scan' && book.filePath) {
    if (isEpubPath(book.filePath)) return (await extractEpubFile(book.filePath)).text
    if (/\.docx$/i.test(book.filePath)) return (await extractWordFile(book.filePath)).text
    if (/\.chm$/i.test(book.filePath)) return (await extractChmFile(book.filePath)).text
  }
  return sourceTextOf(await fs.readFile(sourceFile(book)), sourceName)
}
async function getContent(book: BookSummary): Promise<CachedContent> {
  const key = `${book.fileSize}:${book.updatedAt}`
  const hit = contentCache.get(book.id)
  if (hit && hit.key === key) return hit

  const text = cleanNovelText(await readBookSourceText(book))
  const entry: CachedContent = { key, text, chapters: splitChapters(text) }
  contentCache.delete(book.id)
  contentCache.set(book.id, entry)
  trimContentCache()
  return entry
}

async function findBook(bookId: string): Promise<BookSummary> {
  const book = (await readIndex()).find((item) => item.id === bookId)
  if (!book) throw Object.assign(new Error('书籍不存在'), { code: 'ENOENT' })
  if (book.source === 'scan' && !(await scanSourceExists(book))) {
    await updateBooks((items) => items.filter((item) => item.id !== book.id))
    contentCache.delete(book.id)
    throw Object.assign(new Error('源文件已不存在，已从书架移除'), { code: 'ENOENT' })
  }
  return book
}

// ---------------------------------------------------------------------------------------
// Public book API
// ---------------------------------------------------------------------------------------

/** Scan records point at user files that can be moved/deleted outside the app. */
async function scanSourceExists(book: BookSummary): Promise<boolean> {
  const target = book.archivePath ?? book.filePath
  if (!target) return false
  try {
    await fs.access(target)
    return true
  } catch {
    return false
  }
}

export async function listBooks(): Promise<BookSummary[]> {
  const books = await readIndex()
  const missing = new Set<string>()
  await Promise.all(
    books.map(async (book) => {
      if (book.source === 'scan' && !(await scanSourceExists(book))) missing.add(book.id)
    })
  )
  if (!missing.size) return books
  for (const id of missing) contentCache.delete(id)
  return updateBooks((items) => items.filter((item) => !missing.has(item.id)))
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
  customChars: string[] = [],
  meta: { author?: string; format?: BookFormat } = {}
): Promise<BookDetail> {
  const text = cleanNovelText(rawText, customChars)
  if (!text) throw new Error('文本内容为空')

  const chapters = splitChapters(text)
  const now = new Date().toISOString()
  const cleanTitle = (title || '').trim().replace(/^《/, '').replace(/》$/, '')
  const book: BookSummary = {
    id: `b${Date.now().toString(36)}${crypto.randomBytes(4).toString('hex')}`,
    title: cleanTitle || `未命名文本 ${new Date().toLocaleString('zh-CN')}`,
    author: (meta.author ?? '').trim() || guessAuthor(text),
    source: 'upload',
    format: meta.format ?? 'txt',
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

/** Empties the shelf; uploaded copies are deleted, scan records only leave the index. */
export async function clearBooks(): Promise<BookSummary[]> {
  return withIndexLock(async () => {
    const removed = await readIndex()
    await writeIndex([])
    for (const book of removed) {
      if (book.source === 'upload') await fs.rm(bookDir(book.id), { recursive: true, force: true })
      contentCache.delete(book.id)
    }
    return removed
  })
}
