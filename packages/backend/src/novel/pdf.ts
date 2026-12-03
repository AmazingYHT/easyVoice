/**
 * PDF text extraction backed by unpdf (a serverless pdf.js build). Only text is
 * extracted — scanned/image-only PDFs cannot be read without OCR and are rejected.
 *
 * Books are read page by page so running headers/footers, page numbers and the
 * dotted table of contents can be removed: leaving them in makes the chapter
 * splitter treat every page header ("第三章 刑法的解释 25") as a chapter.
 */

export interface PdfContent {
  text: string
  title?: string
  author?: string
}

const TOC_LEADER = /[.·・…]{3,}\s*\d*\s*$/
const PAGE_NUMBER = /^\s*\d{1,4}\s*$/
/** Running header: a heading marker followed by a page number. */
const HEADER_WITH_PAGE = /^[\[【（(]?\s*第\s*[零一二三四五六七八九十百千万0-9]+\s*[章回节卷集部篇].*\s+\d{1,4}$/
/** Running header: chapter and section markers concatenated with no title. */
const HEADER_CONCAT = /^[\[【（(]?\s*第\s*[零一二三四五六七八九十百千万0-9]+\s*[章回卷]\s*第\s*[零一二三四五六七八九十百千万0-9]+\s*[节卷]?$/
/**
 * Chapter navigation lines ("第十章第一、 二节", "第八章重要法条") come from the
 * mini table of contents printed at each chapter opening. A real heading puts a
 * space before its title; these run the text straight into a second marker or a
 * review-section keyword.
 */
const NAV_LINE =
  /^[\[【（(]?\s*第\s*[零一二三四五六七八九十百千万0-9]+\s*[章回](?=[^\s\n])[^\n]*(?:第|重要法条|司法解释|司法|司考)/
/** A heading marker on its own line, title on the next line. */
const HEADING_ONLY = /^[\[【（(]?\s*第\s*[零一二三四五六七八九十百千万0-9]+\s*[章回节卷集部篇]$/
/** Chrome lines are short; a repeated long paragraph is real content. */
const CHROME_MAX_LEN = 40
const REPEAT_MIN_PAGES = 3

function metaText(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined
}

function normalizeDigits(line: string): string {
  return line.replace(/\d+/g, '#')
}

/**
 * Strip per-page chrome. Page numbers and TOC leader lines go; a short line that
 * repeats (normalized) on several pages is a running header/footer and goes too.
 */
function stripPageChrome(pages: string[]): string {
  const pageLines = pages.map((page) =>
    page
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean)
  )

  const frequency = new Map<string, number>()
  for (const lines of pageLines) {
    const seen = new Set<string>()
    for (const line of lines) {
      if (line.length > CHROME_MAX_LEN || TOC_LEADER.test(line)) continue
      const key = normalizeDigits(line)
      if (seen.has(key)) continue
      seen.add(key)
      frequency.set(key, (frequency.get(key) || 0) + 1)
    }
  }
  const repeated = new Set<string>()
  for (const [key, count] of frequency) {
    if (count >= REPEAT_MIN_PAGES) repeated.add(key)
  }

  return pageLines
    .map((lines) =>
      lines.filter((line) => {
        if (PAGE_NUMBER.test(line)) return false
        if (TOC_LEADER.test(line)) return false
        if (HEADER_WITH_PAGE.test(line)) return false
        if (HEADER_CONCAT.test(line)) return false
        if (NAV_LINE.test(line)) return false
        if (line.length <= CHROME_MAX_LEN && repeated.has(normalizeDigits(line))) return false
        return true
      })
    )
    .filter((lines) => lines.length)
    .map((lines) => lines.join('\n'))
    .join('\n\n')
}

/**
 * Many PDFs set a chapter as two lines ("第一章" / "刑法概说"). Join them so the
 * chapter splitter sees a normal heading line with its title.
 */
function mergeHeadingLines(text: string): string {
  const lines = text.split('\n')
  const merged: string[] = []
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim()
    const next = (lines[i + 1] || '').trim()
    const titleLike =
      next &&
      next.length <= 20 &&
      !/[，。！？；、,;]/.test(next) &&
      !HEADING_ONLY.test(next) &&
      !/^[（(《“"]/.test(next) &&
      !/^\d+[.、]/.test(next)
    if (HEADING_ONLY.test(line) && titleLike) {
      merged.push(`${line} ${next}`)
      i++
      continue
    }
    merged.push(line)
  }
  return merged.join('\n')
}

export async function extractPdfText(buffer: Buffer): Promise<PdfContent> {
  if (buffer.subarray(0, 5).toString('latin1') !== '%PDF-') throw new Error('不是有效的 PDF 文件')
  const { getDocumentProxy, extractText } = await import('unpdf')

  let pdf: Awaited<ReturnType<typeof getDocumentProxy>>
  try {
    pdf = await getDocumentProxy(new Uint8Array(buffer))
  } catch (err) {
    const name = (err as Error)?.name
    if (name === 'PasswordException') throw new Error('该 PDF 已加密，无法解析')
    throw new Error('PDF 文件解析失败')
  }

  try {
    const result = await extractText(pdf, { mergePages: false })
    const pages = Array.isArray(result.text) ? result.text : [result.text]
    const text = mergeHeadingLines(stripPageChrome(pages))
    if (!text.trim()) throw new Error('PDF 中没有可提取的文字（可能是扫描版）')
    const info = (await pdf.getMetadata().catch(() => null))?.info as
      | Record<string, unknown>
      | undefined
    return { text, title: metaText(info?.Title), author: metaText(info?.Author) }
  } finally {
    const destroy = (pdf as unknown as { destroy?: () => Promise<void> }).destroy
    if (destroy) await destroy.call(pdf).catch(() => undefined)
  }
}
