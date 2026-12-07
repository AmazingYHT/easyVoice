import fs from 'fs/promises'
import { cleanNovelText, splitChapters } from './chapter'
import { CHAPTER_TITLE, xhtmlToText } from './epub'
import { decodeTextBuffer } from './storage'

/** CHM (Compiled HTML Help) reader built on the pure-TS chmlib port. */

const MAX_DOCS = 3000
const MAX_PAGE_BYTES = 8 * 1024 * 1024
const PAGE_PATH = /\.x?html?$/i
const TEXT_PATH = /\.txt$/i
// HugeCHM-style novel archives keep chapters as document.write() .txt files and
// only ship navigation HTML shells; pick the text when it carries the bulk.
const TEXT_MODE_MIN_FILES = 2
const TEXT_MODE_MIN_BYTES = 4096
// Plain text renamed to .chm is decoded whole; real ITSF archives are read on demand.
const MAX_FALLBACK_SIZE = 50 * 1024 * 1024

export function looksLikeChmFile(buffer: Buffer): boolean {
  return buffer.length >= 4 && buffer.toString('latin1', 0, 4) === 'ITSF'
}

/** CHM pages declare their charset in the head; honour it before heuristic detection. */
function decodeChmPage(buffer: Buffer): string {
  const limit = Math.min(buffer.length, 4096)
  let head = ''
  for (let i = 0; i < limit; i++) {
    const byte = buffer[i]
    head += byte >= 0x20 && byte <= 0x7e ? String.fromCharCode(byte) : ' '
  }
  const declared =
    /<meta[^>]+charset\s*=\s*["']?\s*([^"'>\s;]+)/i.exec(head)?.[1] ??
    /<\?xml[^>]+encoding\s*=\s*["']([^"']+)["']/i.exec(head)?.[1]
  if (declared) {
    try {
      return new TextDecoder(declared).decode(buffer)
    } catch {
      // Unknown charset name: fall through to the shared detector.
    }
  }
  return decodeTextBuffer(buffer)
}

// chmlib-ts is ESM-only while the backend compiles to CommonJS, so it is loaded
// through a real dynamic import instead of a static require.
type Chmlib = typeof import('chmlib-ts', { with: { 'resolution-mode': 'import' } })
let chmlibPromise: Promise<Chmlib> | null = null
function loadChmlib(): Promise<Chmlib> {
  return (chmlibPromise ??= import('chmlib-ts'))
}

/** Archive paths from a text TOC are relative and may carry anchors/queries. */
function tocKey(raw: string): string {
  const value = raw.trim().replace(/^["']|["']$/g, '')
  const pathPart = value.split('#')[0].split('?')[0].replace(/\\/g, '/')
  let decoded = pathPart
  try {
    decoded = decodeURIComponent(pathPart)
  } catch {
    // keep the raw path
  }
  return decoded.replace(/^\.?\//, '').toLowerCase()
}

function unescapeJs(value: string): string {
  return value.replace(/\\(x[0-9a-fA-F]{2}|u[0-9a-fA-F]{4}|[\s\S])/g, (whole, code: string) => {
    if (code[0] === 'x' || code[0] === 'u') {
      return String.fromCharCode(parseInt(code.slice(1), 16))
    }
    switch (code) {
      case 'n':
        return '\n'
      case 'r':
        return '\r'
      case 't':
        return '\t'
      case 'b':
        return '\b'
      case 'f':
        return '\f'
      case 'v':
        return '\v'
      case '0':
        return '\0'
      default:
        return code
    }
  })
}

/** HugeCHM chapter files wrap their HTML in `document.write("...")` calls. */
function unwrapJsWrites(source: string): string {
  if (!/document\.write\s*\(/.test(source)) return source
  const parts: string[] = []
  const re = /document\.write\s*\(\s*(['"])((?:\\.|(?!\1)[\s\S])*?)\1\s*\)/g
  for (const match of source.matchAll(re)) parts.push(unescapeJs(match[2]))
  return parts.length ? parts.join('') : source
}

interface PageEntry {
  path: string
  name?: string
}

function flattenToc(
  entries: import('chmlib-ts', { with: { 'resolution-mode': 'import' } }).ChmTocEntry[],
  out: PageEntry[]
): void {
  for (const entry of entries) {
    if (entry.local) {
      const key = tocKey(entry.local)
      if (PAGE_PATH.test(key)) out.push({ path: key, name: entry.name.trim() || undefined })
    }
    flattenToc(entry.children, out)
  }
}

function firstLineOf(text: string): string | undefined {
  for (const line of text.split('\n')) {
    const value = line.trim()
    if (value) return value.length <= 40 ? value : undefined
  }
  return undefined
}

type ChmInstance = import('chmlib-ts', { with: { 'resolution-mode': 'import' } }).ChmFile

async function readChm(chm: ChmInstance, lib: Chmlib): Promise<{ text: string; title?: string }> {
  const { ChmEnumerateFlags, parseSystemInfo, parseToc } = lib
  try {
    const systemRaw = await chm.getSystemRaw()
    const system = systemRaw ? parseSystemInfo(systemRaw) : undefined

    const htmlEntries: PageEntry[] = []
    const textEntries: PageEntry[] = []
    let htmlBytes = 0
    let textBytes = 0
    let tocCandidate: string | undefined
    for await (const entry of chm.enumerate(ChmEnumerateFlags.Files | ChmEnumerateFlags.Normal)) {
      if (!entry.path) continue
      if (entry.path.lastIndexOf('.hhc') === entry.path.length - 4) {
        if (!tocCandidate || entry.path.split('/').length < tocCandidate.split('/').length) {
          tocCandidate = entry.path
        }
      } else if (Number(entry.length) > 0 && PAGE_PATH.test(entry.path)) {
        htmlEntries.push({ path: entry.path })
        htmlBytes += Number(entry.length)
      } else if (Number(entry.length) > 0 && TEXT_PATH.test(entry.path)) {
        textEntries.push({ path: entry.path })
        textBytes += Number(entry.length)
      }
    }

    const textMode =
      textEntries.length >= TEXT_MODE_MIN_FILES &&
      textBytes >= TEXT_MODE_MIN_BYTES &&
      textBytes >= htmlBytes
    const contentEntries = textMode ? textEntries : htmlEntries
    const byKey = new Map(contentEntries.map((entry) => [tocKey(entry.path), entry] as const))

    // TOC order first (with its display names), then whatever the TOC misses.
    const ordered: PageEntry[] = []
    const seen = new Set<string>()
    const push = (rawPath: string, name?: string) => {
      const key = tocKey(rawPath)
      const hit = byKey.get(key)
      if (!hit || seen.has(key)) return
      seen.add(key)
      ordered.push({ path: hit.path, name })
    }

    const tocPath = system?.tocFile || tocCandidate
    if (tocPath && !textMode) {
      try {
        const tocUnit = await chm.resolve(tocPath.startsWith('/') ? tocPath : `/${tocPath}`)
        if (tocUnit) {
          const tocText = decodeChmPage(Buffer.from(await chm.retrieve(tocUnit)))
          const tocPages: PageEntry[] = []
          flattenToc(parseToc(tocText).entries, tocPages)
          for (const page of tocPages) push(page.path, page.name)
        }
      } catch {
        // A broken TOC is not fatal: fall back to archive order below.
      }
    }
    const rest = [...contentEntries].sort((a, b) =>
      a.path.localeCompare(b.path, undefined, { numeric: true })
    )
    for (const entry of rest) push(entry.path)

    const pages: { title?: string; text: string }[] = []
    for (const page of ordered) {
      if (pages.length >= MAX_DOCS) break
      const unit = await chm.resolve(page.path)
      if (!unit || Number(unit.length) > MAX_PAGE_BYTES) continue
      const isText = TEXT_PATH.test(page.path)
      let raw = unwrapJsWrites(decodeChmPage(Buffer.from(await chm.retrieve(unit))))
      // These templates separate paragraphs with unclosed <p> tags, which would
      // otherwise leave the whole chapter on one line (mixing body into the title).
      if (isText) raw = raw.replace(/<p\b[^>]*>/gi, '\n')
      const doc = isText && !raw.includes('<')
        ? { title: undefined as string | undefined, text: raw }
        : xhtmlToText(raw)
      const text = doc.text.trim()
      if (!text) continue
      pages.push({ title: doc.title || page.name || firstLineOf(text), text })
    }
    if (!pages.length) throw new Error('CHM 中没有可读的正文')

    let text = pages.map((page) => page.text).join('\n\n')
    // Documentation CHMs title their pages without "第N章"; synthesize one heading
    // per page so the book does not collapse into a single chapter (same rule as EPUB).
    const naturalCount = splitChapters(cleanNovelText(text)).length
    const titledPages = pages.filter((page) => page.title && CHAPTER_TITLE.test(page.title)).length
    if (pages.length > 1 && naturalCount < pages.length && titledPages < pages.length) {
      text = pages
        .map((page, index) => `第${index + 1}章 ${page.title ?? ''}`.trim() + `\n\n${page.text}`)
        .join('\n\n')
    }

    return { text, title: system?.title?.trim() || undefined }
  } finally {
    chm.close()
  }
}

export async function extractChmText(buffer: Buffer): Promise<{ text: string; title?: string }> {
  const lib = await loadChmlib()
  const chm = await lib.ChmFile.open(lib.chmReaderFromBuffer(new Uint8Array(buffer)))
  return readChm(chm, lib)
}

async function readHead(filePath: string, length: number): Promise<Buffer> {
  const handle = await fs.open(filePath, 'r')
  try {
    const buffer = Buffer.alloc(length)
    const { bytesRead } = await handle.read(buffer, 0, length, 0)
    return buffer.subarray(0, bytesRead)
  } finally {
    await handle.close()
  }
}

/**
 * Read a CHM straight from disk: chmlib's file reader does positional reads, so
 * large HugeCHM novel compilations are not loaded into memory.
 */
export async function extractChmFile(filePath: string): Promise<{ text: string; title?: string }> {
  const stat = await fs.stat(filePath)
  const head = await readHead(filePath, 4)
  if (head.length >= 4 && head.toString('latin1', 0, 4) === 'ITSF') {
    const lib = await loadChmlib()
    const chm = await lib.ChmFile.open(lib.chmReaderFromFile(filePath))
    return readChm(chm, lib)
  }
  if (stat.size > MAX_FALLBACK_SIZE) throw new Error('文件过大，无法解析')
  return { text: decodeTextBuffer(await fs.readFile(filePath)) }
}
