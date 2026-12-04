import WordExtractor from 'word-extractor'
import { openZip, readZipEntry } from './epub'

export interface WordText {
  text: string
  title?: string
  author?: string
}

const OLE_MAGIC = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])
const ZIP_MAGIC = 0x04034b50

/** A .doc starts with the OLE2 compound header, a .docx is a zip archive. */
export function looksLikeWordFile(buffer: Buffer): boolean {
  if (buffer.length >= 8 && buffer.subarray(0, 8).equals(OLE_MAGIC)) return true
  return buffer.length >= 4 && buffer.readUInt32LE(0) === ZIP_MAGIC
}

function decodeXmlEntities(input: string): string {
  return input
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex: string) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec: string) => String.fromCodePoint(Number(dec)))
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&')
}

function coreField(xml: string, tag: string): string | undefined {
  const match = new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)</${tag}>`).exec(xml)
  const value = match?.[1].replace(/<[^>]+>/g, '').trim()
  return value ? decodeXmlEntities(value) : undefined
}

/**
 * .docx metadata lives in docProps/core.xml. Only the title is used: dc:creator is
 * usually the Windows account of whoever saved the file, not the book's author.
 */
function docxMeta(buffer: Buffer): { title?: string } {
  try {
    const entries = openZip(buffer)
    const core = readZipEntry(buffer, entries, 'docProps/core.xml')
    if (!core) return {}
    return { title: coreField(core.toString('utf8'), 'dc:title') }
  } catch {
    return {}
  }
}

/**
 * word-extractor feeds 4KB buffers straight into its SAX parser, which decodes each
 * chunk on its own: a multi-byte character split across the boundary turns into
 * U+FFFD replacement chars. Parsing document.xml ourselves decodes the whole stream
 * at once and avoids that loss.
 */
function documentXmlBody(xml: string): string {
  let content = xml
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<w:del\b[\s\S]*?<\/w:del>/g, '')
    .replace(/<w:instrText\b[^>]*>[\s\S]*?<\/w:instrText>/g, '')
    .replace(/<w:delText\b[^>]*>[\s\S]*?<\/w:delText>/g, '')
    .replace(/<w:tab\b[^>]*\/>/g, '\t')
    .replace(/<w:(?:br|cr)\b[^>]*\/>/g, '\n')
    .replace(/<\/w:p>/g, '\n')
    .replace(/<\/w:tc>/g, '\t')
    .replace(/<\/w:tr>/g, '\n')
    .replace(/<[^>]+>/g, '')
  content = decodeXmlEntities(content).replace(/\r\n?/g, '\n').replace(/\uFEFF/g, '')
  return content
    .split('\n')
    .map((line) => line.replace(/[ \t]+$/g, ''))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

function docxBodyText(buffer: Buffer): string {
  try {
    const entries = openZip(buffer)
    const name = [...entries.keys()].find((key) => /^word\/document\.xml$/i.test(key))
    const xml = name ? readZipEntry(buffer, entries, name) : null
    return xml ? documentXmlBody(new TextDecoder('utf-8').decode(xml)) : ''
  } catch {
    return ''
  }
}

let extractor: WordExtractor | undefined

/** Body text of a Word document; OLE (.doc) vs zip (.docx) is detected by signature. */
export async function extractWordText(buffer: Buffer): Promise<WordText> {
  if (buffer.length >= 4 && buffer.readUInt32LE(0) === ZIP_MAGIC) {
    const body = docxBodyText(buffer)
    if (body) return { text: body, ...docxMeta(buffer) }
  }
  extractor ??= new WordExtractor()
  let body: string
  try {
    body = (await extractor.extract(buffer)).getBody()
  } catch (err) {
    const message = (err as Error).message || ''
    if (/password|encrypt/i.test(message)) throw new Error('文档已加密，暂不支持')
    throw new Error(`无法解析 Word 文档：${message.slice(0, 80) || '文件可能已损坏'}`)
  }
  if (!body.trim()) throw new Error('文档中没有可识别的正文')
  return { text: body, ...docxMeta(buffer) }
}
