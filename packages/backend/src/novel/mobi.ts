import { splitChapters } from './chapter'
import { xhtmlToText } from './epub'

/**
 * Dependency-free MOBI reader: PalmDB container + PalmDOC (LZ77) text records,
 * with title/author from the EXTH block. HUFF/CDIC and DRM-protected files are
 * rejected — they need a full Kindle stack that no mainstream MOBI carries.
 */

const UTF8 = 65001
const CP1252 = 1252

export interface MobiContent {
  text: string
  title?: string
  author?: string
}

function decodeWith(buffer: Buffer, encoding: number): string {
  return encoding === UTF8 ? buffer.toString('utf8') : buffer.toString('latin1')
}

/** PalmDOC LZ77: literals, byte runs, back-references and space+char pairs. */
function palmdocDecompress(record: Buffer): Buffer {
  const out: number[] = []
  let i = 0
  while (i < record.length) {
    const c = record[i++]
    if (c >= 1 && c <= 8) {
      for (let k = 0; k < c && i < record.length; k++) out.push(record[i++])
    } else if (c < 0x80) {
      out.push(c)
    } else if (c >= 0xc0) {
      out.push(32, c ^ 0x80)
    } else {
      if (i >= record.length) break
      const pair = (c << 8) | record[i++]
      const distance = (pair >> 3) & 0x7ff
      const length = (pair & 7) + 3
      const start = out.length - distance
      for (let k = 0; k < length; k++) out.push(out[start + k] ?? 0)
    }
  }
  return Buffer.from(out)
}

/** Backward-encoded Mobipocket variable-width integer ending at `end`. */
function backwardInt(record: Buffer, end: number): number {
  let num = 0
  let bitpos = 0
  let pos = end
  while (pos > 0) {
    const byte = record[pos - 1]
    pos -= 1
    num |= (byte & 0x7f) << bitpos
    bitpos += 7
    // The first (most significant) byte carries bit 8; earlier reads are continuations.
    if ((byte & 0x80) !== 0 || bitpos >= 28 || pos === 0) break
  }
  return num
}

/**
 * KindleGen appends trailing entries after the compressed stream of every text
 * record (MOBI header "extra data flags"): a multibyte-overlap entry and/or
 * TBS/uncrossable-break entries. They are not compressed and must be removed
 * before decompression, or boundary bytes turn the text into mojibake.
 */
function trimTrailingData(record: Buffer, flags: number): Buffer {
  if (!flags) return record
  const masks: number[] = []
  for (let mask = 1; mask <= 0x8000; mask <<= 1) if (flags & mask) masks.push(mask)
  let end = record.length
  // Entries sit in bit order, so strip the highest bit first (it is at the very end).
  for (let i = masks.length - 1; i >= 0; i--) {
    if (end <= 0) break
    if (masks[i] === 1) {
      // Multibyte overlap: N terminal bytes plus one size/flags byte (low 2 bits = N).
      const count = record[end - 1] & 0x3
      end -= count + 1
    } else {
      end -= backwardInt(record, end)
    }
  }
  return record.subarray(0, Math.max(0, end))
}

function readExth(
  buffer: Buffer,
  offset: number,
  encoding: number
): { title?: string; author?: string } {
  if (offset + 12 > buffer.length || buffer.toString('ascii', offset, offset + 4) !== 'EXTH') {
    return {}
  }
  const count = buffer.readUInt32BE(offset + 8)
  let cursor = offset + 12
  let title: string | undefined
  let author: string | undefined
  for (let i = 0; i < count; i++) {
    if (cursor + 8 > buffer.length) break
    const type = buffer.readUInt32BE(cursor)
    const size = buffer.readUInt32BE(cursor + 4)
    if (size < 8 || cursor + size > buffer.length) break
    const value = decodeWith(buffer.subarray(cursor + 8, cursor + size), encoding).trim()
    if (type === 503 && value && !title) title = value
    if (type === 100 && value && !author) author = value
    cursor += size
  }
  return { title, author }
}

/** Reads PalmDB record offsets; index 0 is the PalmDOC/MOBI header record. */
function recordOffsets(buffer: Buffer): number[] {
  const count = buffer.readUInt16BE(76)
  const offsets: number[] = []
  for (let i = 0; i < count; i++) {
    const at = 78 + i * 8
    if (at + 4 > buffer.length) throw new Error('MOBI 文件结构损坏')
    offsets.push(buffer.readUInt32BE(at))
  }
  return offsets
}

export function extractMobiText(buffer: Buffer): MobiContent {
  if (buffer.length < 86 || buffer.toString('ascii', 60, 68) !== 'BOOKMOBI') {
    throw new Error('不是有效的 MOBI 文件')
  }
  const offsets = recordOffsets(buffer)
  const rec0 = offsets[0]
  if (rec0 === undefined || rec0 + 16 > buffer.length) throw new Error('MOBI 文件结构损坏')

  const compression = buffer.readUInt16BE(rec0)
  const textRecords = buffer.readUInt16BE(rec0 + 8)
  const encryption = buffer.readUInt16BE(rec0 + 12)
  if (encryption !== 0) throw new Error('该 MOBI 已加密（DRM），无法解析')
  if (compression === 17480 || compression === 17481) {
    throw new Error('暂不支持 HUFF/CDIC 压缩的 MOBI 文件')
  }
  if (compression !== 1 && compression !== 2) throw new Error(`不支持的 MOBI 压缩方式（${compression}）`)

  let encoding = CP1252
  let fullName: string | undefined
  let exth: { title?: string; author?: string } = {}
  let extraDataFlags = 0
  const mobiOff = rec0 + 16
  if (mobiOff + 132 <= buffer.length && buffer.toString('ascii', mobiOff, mobiOff + 4) === 'MOBI') {
    encoding = buffer.readUInt32BE(mobiOff + 12)
    const headerLen = buffer.readUInt32BE(mobiOff + 4)
    const nameOffset = buffer.readUInt32BE(mobiOff + 68)
    const nameLength = buffer.readUInt32BE(mobiOff + 72)
    if (headerLen >= 0xe4 && rec0 + 0xf2 + 2 <= buffer.length) {
      extraDataFlags = buffer.readUInt16BE(rec0 + 0xf2)
    }
    if (nameLength > 0 && rec0 + nameOffset + nameLength <= buffer.length) {
      fullName =
        decodeWith(buffer.subarray(rec0 + nameOffset, rec0 + nameOffset + nameLength), encoding).trim() ||
        undefined
    }
    // Some writers leave the EXTH flag unset even when the block is present;
    // readExth checks the signature itself, so always try.
    exth = readExth(buffer, mobiOff + headerLen, encoding)
  }

  const parts: Buffer[] = []
  for (let i = 1; i <= textRecords; i++) {
    const start = offsets[i]
    if (start === undefined || start >= buffer.length) break
    const end = offsets[i + 1] ?? buffer.length
    const record = trimTrailingData(buffer.subarray(start, end), extraDataFlags)
    parts.push(compression === 1 ? record : palmdocDecompress(record))
  }
  if (!parts.length) throw new Error('MOBI 中没有可读的正文')

  // Records are concatenated before decoding so multi-byte characters split
  // across record boundaries stay intact.
  const raw = decodeWith(Buffer.concat(parts), encoding)
    .replace(/\u0000/g, '')
    .replace(/\uFEFF/g, '')
    .trim()
  const text = buildText(raw)
  if (!text.trim()) throw new Error('MOBI 中没有可读的正文')

  return { text, title: exth.title || fullName, author: exth.author }
}

/**
 * MOBI bodies often carry no "第N章" heading markup; KindleGen separates
 * sections with <mbp:pagebreak/> and each page starts with a bare title line.
 * When headings are too few, synthesize one chapter heading per page so the
 * novel does not collapse into a single giant chapter.
 */
function buildText(raw: string): string {
  const hasMarkup = /<[a-zA-Z!/][^>]*>/.test(raw)
  if (!/<mbp:pagebreak\b/i.test(raw)) return hasMarkup ? xhtmlToText(raw).text : raw

  const pages = raw
    .split(/<mbp:pagebreak\s*\/?>/i)
    .map((page) => xhtmlToText(page))
    .filter((page) => {
      if (!page.text) return false
      // Converted books often end with a duplicated TOC anchor page.
      const first = page.text.split('\n').find((line) => line.trim())
      return !/^table of contents$/i.test(first?.trim() ?? '')
    })
  if (!pages.length) return ''

  let text = pages.map((page) => page.text).join('\n\n')
  if (pages.length > 1 && splitChapters(text).length < pages.length) {
    text = pages
      .map((page, index) => {
        const lines = page.text.split('\n')
        const firstIndex = lines.findIndex((line) => line.trim())
        const firstLine = firstIndex >= 0 ? lines[firstIndex].trim() : ''
        const headingText = (page.title || firstLine).trim()
        const rawTitle = headingText.replace(/^\d{1,3}\s*[.．、]\s*/, '')
        const title = rawTitle.length <= 40 ? rawTitle : ''
        // The first line usually is the heading itself; drop it from the body.
        if (title && firstLine === headingText) lines.splice(firstIndex, 1)
        return `第${index + 1}章 ${title}`.trim() + `\n\n${lines.join('\n').trim()}`
      })
      .join('\n\n')
  }
  return text
}
