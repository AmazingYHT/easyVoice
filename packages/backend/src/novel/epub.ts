import fs from 'fs/promises'
import zlib from 'zlib'
import { cleanNovelText, splitChapters } from './chapter'

/**
 * Dependency-free EPUB reader: a minimal ZIP parser (stored/deflate) plus OPF spine
 * extraction. Chapter boundaries come from the existing text splitter, so EPUB books
 * behave exactly like txt ones downstream.
 */

const EOCD_SIGNATURE = 0x06054b50
const CENTRAL_SIGNATURE = 0x02014b50
const LOCAL_SIGNATURE = 0x04034b50
const MAX_ENTRY_SIZE = 64 * 1024 * 1024
const MAX_CENTRAL_SIZE = 64 * 1024 * 1024
const MAX_DOCS = 3000

export interface EpubContent {
  text: string
  title?: string
  author?: string
  docs: number
}

export interface ZipEntry {
  method: number
  compressedSize: number
  size: number
  offset: number
}

function decodeEntryName(raw: Buffer, utf8Flag: boolean): string {
  if (utf8Flag) return raw.toString('utf8')
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(raw)
  } catch {
    // Windows ZIP tools often store GBK names without setting the UTF-8 flag.
    try {
      return new TextDecoder('gbk', { fatal: true }).decode(raw)
    } catch {
      return raw.toString('latin1')
    }
  }
}

/** Parse a ZIP central directory. Also used for archive containers (zip novels). */
export function openZip(buffer: Buffer): Map<string, ZipEntry> {
  const eocd = findEocd(buffer)
  if (eocd < 0) throw new Error('不是有效的 ZIP 文件')
  const count = buffer.readUInt16LE(eocd + 10)
  const dirOffset = buffer.readUInt32LE(eocd + 16)
  if (count === 0xffff || dirOffset === 0xffffffff) throw new Error('暂不支持 ZIP64 格式的压缩包')
  return parseCentralEntries(buffer.subarray(dirOffset), count, 0)
}

function findEocd(view: Buffer): number {
  if (view.length < 22) return -1
  const min = Math.max(0, view.length - 22 - 0xffff)
  for (let i = view.length - 22; i >= min; i--) {
    if (view.readUInt32LE(i) === EOCD_SIGNATURE) return i
  }
  return -1
}

function parseCentralEntries(view: Buffer, count: number, offsetBase: number): Map<string, ZipEntry> {
  const entries = new Map<string, ZipEntry>()
  let offset = 0
  for (let i = 0; i < count; i++) {
    if (offset + 46 > view.length || view.readUInt32LE(offset) !== CENTRAL_SIGNATURE) break
    const flags = view.readUInt16LE(offset + 8)
    const method = view.readUInt16LE(offset + 10)
    const compressedSize = view.readUInt32LE(offset + 20)
    const size = view.readUInt32LE(offset + 24)
    const nameLen = view.readUInt16LE(offset + 28)
    const extraLen = view.readUInt16LE(offset + 30)
    const commentLen = view.readUInt16LE(offset + 32)
    const localOffset = view.readUInt32LE(offset + 42)
    if (compressedSize === 0xffffffff || size === 0xffffffff || localOffset === 0xffffffff) {
      throw new Error('暂不支持 ZIP64 格式的压缩包')
    }
    // Some Windows zip tools write backslash separators; EPUB paths are always POSIX.
    const name = decodeEntryName(view.subarray(offset + 46, offset + 46 + nameLen), (flags & 0x800) !== 0)
      .replace(/\\/g, '/')
    entries.set(name, { method, compressedSize, size, offset: offsetBase + localOffset })
    offset += 46 + nameLen + extraLen + commentLen
  }
  return entries
}

/** Random-access view of a ZIP container: the whole buffer, or a file on disk. */
export interface ZipSource {
  size: number
  read(offset: number, length: number): Promise<Buffer>
}

function bufferSource(buffer: Buffer): ZipSource {
  return {
    size: buffer.length,
    read: async (offset, length) => buffer.subarray(offset, offset + length),
  }
}

/** Open a file for positional reads; the caller must call close(). */
export async function openZipFile(
  filePath: string
): Promise<{ source: ZipSource; close: () => Promise<void> }> {
  const handle = await fs.open(filePath, 'r')
  try {
    const { size } = await handle.stat()
    const source: ZipSource = {
      size,
      read: async (offset, length) => {
        const want = Math.min(length, Math.max(0, size - offset))
        const buffer = Buffer.allocUnsafe(want)
        let filled = 0
        while (filled < want) {
          const { bytesRead } = await handle.read(buffer, filled, want - filled, offset + filled)
          if (!bytesRead) break
          filled += bytesRead
        }
        return filled === want ? buffer : buffer.subarray(0, filled)
      },
    }
    return { source, close: () => handle.close() }
  } catch (err) {
    await handle.close()
    throw err
  }
}

/** Parse a ZIP central directory through positional reads (no whole-file buffer). */
export async function openZipFromSource(source: ZipSource): Promise<Map<string, ZipEntry>> {
  const tailLen = Math.min(source.size, 22 + 0xffff)
  if (tailLen < 22) throw new Error('不是有效的 ZIP 文件')
  const tailStart = source.size - tailLen
  const tail = await source.read(tailStart, tailLen)
  const eocd = findEocd(tail)
  if (eocd < 0) throw new Error('不是有效的 ZIP 文件')
  const count = tail.readUInt16LE(eocd + 10)
  const dirOffset = tail.readUInt32LE(eocd + 16)
  if (count === 0xffff || dirOffset === 0xffffffff) throw new Error('暂不支持 ZIP64 格式的压缩包')
  const dirSize = tailStart + eocd - dirOffset
  if (dirSize <= 0) throw new Error('压缩包内部结构损坏')
  if (dirSize > MAX_CENTRAL_SIZE) throw new Error('压缩包目录过大，暂不支持')
  const dir =
    dirOffset >= tailStart
      ? tail.subarray(dirOffset - tailStart, dirOffset - tailStart + dirSize)
      : await source.read(dirOffset, dirSize)
  return parseCentralEntries(dir, count, 0)
}

function readEntry(buffer: Buffer, entry: ZipEntry): Buffer {
  const offset = entry.offset
  if (offset + 30 > buffer.length || buffer.readUInt32LE(offset) !== LOCAL_SIGNATURE) {
    throw new Error('压缩包内部结构损坏')
  }
  const nameLen = buffer.readUInt16LE(offset + 26)
  const extraLen = buffer.readUInt16LE(offset + 28)
  const start = offset + 30 + nameLen + extraLen
  const raw = buffer.subarray(start, start + entry.compressedSize)
  if (entry.method === 0) return raw
  if (entry.method === 8) return zlib.inflateRawSync(raw, { maxOutputLength: MAX_ENTRY_SIZE })
  throw new Error(`不支持的压缩方式（${entry.method}）`)
}

function findEntry(entries: Map<string, ZipEntry>, name: string): ZipEntry | undefined {
  const direct = entries.get(name)
  if (direct) return direct
  const target = name.toLowerCase()
  for (const [key, entry] of entries) {
    if (key.toLowerCase() === target) return entry
  }
  return undefined
}

/** Read one ZIP entry by name (case-insensitive fallback); null when absent. */
export function readZipEntry(
  buffer: Buffer,
  entries: Map<string, ZipEntry>,
  name: string
): Buffer | null {
  const entry = findEntry(entries, name)
  return entry ? readEntry(buffer, entry) : null
}

async function readEntryFrom(source: ZipSource, entry: ZipEntry): Promise<Buffer> {
  // The async reader only ever loads manifest documents; a corrupt entry claiming
  // hundreds of MB must not turn into an allocation.
  if (entry.compressedSize > MAX_ENTRY_SIZE) throw new Error('压缩包条目过大，暂不支持')
  const header = await source.read(entry.offset, 30)
  if (header.length < 30 || header.readUInt32LE(0) !== LOCAL_SIGNATURE) {
    throw new Error('压缩包内部结构损坏')
  }
  const nameLen = header.readUInt16LE(26)
  const extraLen = header.readUInt16LE(28)
  const data = await source.read(entry.offset + 30 + nameLen + extraLen, entry.compressedSize)
  if (entry.method === 0) return data
  if (entry.method === 8) return zlib.inflateRawSync(data, { maxOutputLength: MAX_ENTRY_SIZE })
  throw new Error(`不支持的压缩方式（${entry.method}）`)
}

/** Read one ZIP entry through positional reads (case-insensitive fallback). */
export async function readZipEntryFrom(
  source: ZipSource,
  entries: Map<string, ZipEntry>,
  name: string
): Promise<Buffer | null> {
  const entry = findEntry(entries, name)
  return entry ? readEntryFrom(source, entry) : null
}

function decodeMarkup(raw: Buffer): string {
  if (raw.length >= 2 && raw[0] === 0xff && raw[1] === 0xfe) {
    return new TextDecoder('utf-16le').decode(raw.subarray(2))
  }
  if (raw.length >= 2 && raw[0] === 0xfe && raw[1] === 0xff) {
    return new TextDecoder('utf-16be').decode(raw.subarray(2))
  }
  return new TextDecoder('utf-8').decode(raw)
}

async function readEntryTextFrom(
  source: ZipSource,
  entries: Map<string, ZipEntry>,
  name: string
): Promise<string | null> {
  const raw = await readZipEntryFrom(source, entries, name)
  return raw ? decodeMarkup(raw) : null
}

function attr(tag: string, name: string): string | undefined {
  const match = tag.match(new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i'))
  return match ? match[1] ?? match[2] : undefined
}

const NAMED_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  mdash: '—',
  ndash: '–',
  hellip: '…',
  lsquo: '‘',
  rsquo: '’',
  ldquo: '“',
  rdquo: '”',
  middot: '·',
  times: '×',
  divide: '÷',
  copy: '©',
  reg: '®',
  trade: '™',
  deg: '°',
  plusmn: '±',
  bull: '•',
  laquo: '«',
  raquo: '»',
  sect: '§',
  para: '¶',
}

function decodeEntities(text: string): string {
  return text.replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z][a-zA-Z0-9]*);/g, (whole, body: string) => {
    if (body[0] === '#') {
      const code =
        body[1] === 'x' || body[1] === 'X' ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10)
      if (!Number.isFinite(code)) return whole
      try {
        return String.fromCodePoint(code)
      } catch {
        return whole
      }
    }
    return NAMED_ENTITIES[body] ?? whole
  })
}

/** Visible text of an inline fragment (uses for dc:title, dc:creator, headings). */
function textOf(fragment?: string): string | undefined {
  if (!fragment) return undefined
  const value = decodeEntities(fragment.replace(/<[^>]+>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim()
  return value || undefined
}

function safeDecodeUri(value: string): string {
  try {
    return decodeURIComponent(value)
  } catch {
    return value
  }
}

function resolveHref(opfPath: string, href: string): string {
  const target = safeDecodeUri(href.split('#')[0].split('?')[0])
  const dir = opfPath.includes('/') ? opfPath.slice(0, opfPath.lastIndexOf('/') + 1) : ''
  const parts: string[] = []
  for (const segment of `${dir}${target}`.replace(/\\/g, '/').split('/')) {
    if (!segment || segment === '.') continue
    if (segment === '..') parts.pop()
    else parts.push(segment)
  }
  return parts.join('/')
}

/** Visible text of an EPUB XHTML document; reused by the MOBI reader. */
export function xhtmlToText(html: string): { title?: string; text: string } {
  let content = html.replace(/<!--[\s\S]*?-->/g, '')
  const title = textOf(content.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i)?.[1])
  content = content.replace(/<head\b[\s\S]*?<\/head>/gi, '')
  content = content.replace(/<(script|style|rt|rp)\b[^>]*>[\s\S]*?<\/\1>/gi, '')
  const heading = textOf(content.match(/<h[1-3]\b[^>]*>([\s\S]*?)<\/h[1-3]>/i)?.[1])
  content = content.replace(/<(?:br|hr)\s*\/?>/gi, '\n')
  content = content.replace(
    /<\/(?:p|div|section|article|h[1-6]|li|tr|td|th|table|blockquote|dd|dt|figcaption|header|footer|aside)>/gi,
    '\n'
  )
  content = decodeEntities(content.replace(/<[^>]+>/g, ''))
  const text = content
    .split('\n')
    .map((line) => line.replace(/[ \t\u00a0\u3000]+/g, ' ').trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
  return { title: heading || title, text }
}

function chapterCountOf(text: string): number {
  return splitChapters(cleanNovelText(text)).length
}

export const CHAPTER_TITLE = /^\s*(第\s*[零一二三四五六七八九十百千万0-9]+\s*[章回卷节集部篇]|卷\s*[零一二三四五六七八九十百千万0-9]|Chapter\s+\d+|序言|前言|引言|楔子|尾声|后记|番外|目录|正文)/i

/** Extract readable plain text from an EPUB buffer, following the OPF spine order. */
export async function extractEpubText(buffer: Buffer): Promise<EpubContent> {
  return extractEpubFromSource(bufferSource(buffer))
}

/**
 * Extract an EPUB straight from disk: only the central directory and the manifest
 * documents are read, so illustrated or video-heavy books cost no more memory than
 * their text no matter how large the file is.
 */
export async function extractEpubFile(filePath: string): Promise<EpubContent> {
  const { source, close } = await openZipFile(filePath)
  try {
    return await extractEpubFromSource(source)
  } finally {
    await close()
  }
}

async function extractEpubFromSource(source: ZipSource): Promise<EpubContent> {
  let entries: Map<string, ZipEntry>
  try {
    entries = await openZipFromSource(source)
  } catch (err) {
    if ((err as Error).message === '不是有效的 ZIP 文件') throw new Error('不是有效的 EPUB 文件')
    throw err
  }

  const container = await readEntryTextFrom(source, entries, 'META-INF/container.xml')
  let opfPath = container?.match(/<rootfile\b[^>]*\bfull-path\s*=\s*["']([^"']+)["']/i)?.[1] ?? ''
  if (!opfPath) opfPath = [...entries.keys()].find((name) => /\.opf$/i.test(name)) ?? ''
  opfPath = opfPath.replace(/\\/g, '/')
  if (!opfPath) throw new Error('EPUB 中未找到内容清单（OPF）')
  const opf = await readEntryTextFrom(source, entries, opfPath)
  if (!opf) throw new Error('EPUB 内容清单读取失败')

  const title = textOf(opf.match(/<dc:title[^>]*>([\s\S]*?)<\/dc:title>/i)?.[1])
  const author = textOf(opf.match(/<dc:creator[^>]*>([\s\S]*?)<\/dc:creator>/i)?.[1])

  const manifest = new Map<string, { href: string; type: string; properties: string }>()
  for (const tag of opf.match(/<item\b[^>]*>/gi) ?? []) {
    const id = attr(tag, 'id')
    const href = attr(tag, 'href')
    if (id && href) {
      manifest.set(id, {
        href,
        type: attr(tag, 'media-type') ?? '',
        properties: attr(tag, 'properties') ?? '',
      })
    }
  }

  const spineIds = (opf.match(/<itemref\b[^>]*>/gi) ?? [])
    .map((tag) => attr(tag, 'idref'))
    .filter((id): id is string => !!id)
  const ordered = spineIds.length
    ? spineIds.map((id) => manifest.get(id))
    : [...manifest.values()]

  const docs: { title?: string; text: string }[] = []
  for (const item of ordered) {
    if (!item || docs.length >= MAX_DOCS) continue
    if (/\bnav\b/.test(item.properties)) continue
    if (!/html?$/i.test(item.type) && !/\.x?html?$/i.test(item.href)) continue
    const raw = await readEntryTextFrom(source, entries, resolveHref(opfPath, item.href))
    if (!raw) continue
    const doc = xhtmlToText(raw)
    if (doc.text) docs.push(doc)
  }

  if (!docs.length) throw new Error('EPUB 中没有可读的正文')
  let text = docs.map((doc) => doc.text).join('\n\n')
  // Some EPUBs title their files without "第N章"-style headings; fall back to one
  // synthesized chapter heading per spine document so the book does not collapse
  // into too few chapters (stray in-body "第X章" mentions must not win either).
  const naturalCount = chapterCountOf(text)
  const titledDocs = docs.filter((doc) => doc.title && CHAPTER_TITLE.test(doc.title)).length
  if (docs.length > 1 && naturalCount < docs.length && titledDocs < docs.length) {
    text = docs
      .map((doc, index) => `第${index + 1}章 ${doc.title ?? ''}`.trim() + `\n\n${doc.text}`)
      .join('\n\n')
  }
  return { text, title, author, docs: docs.length }
}
