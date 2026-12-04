import type { ChapterMeta } from './types'

const CHAPTER_PATTERN_SOURCES = [
  '^\\s*[\\[【（(]?\\s*第\\s*[零一二三四五六七八九十百千万0-9]+\\s*(?:章|回(?!合)).*$',
  '^\\s*Chapter\\s+\\d+.*$',
  '^\\s*[\\[【（(]?\\s*第\\s*[零一二三四五六七八九十百千万0-9]+\\s*[卷节集部篇].*$',
  '^\\s*卷\\s*[零一二三四五六七八九十百千万0-9]+.*$',
  '^\\s*[零一二三四五六七八九十百千万0-9]+\\s*、.*$',
  '^\\s*(序言|前言|引言|楔子|尾声|后记|番外|目录|正文)$',
]

const FALLBACK_PATTERN = '^.*第\\s*[零一二三四五六七八九十百千万0-9]+\\s*[章回].*$'

/** A pattern needs this many hits to win over finer-grained numbered lists. */
const MIN_HEADINGS = 3

function countMatches(content: string, source: string, flags = 'gm'): number {
  return [...content.matchAll(new RegExp(source, flags))].length
}

/**
 * Pick a chapter pattern by structural level, not raw hit count: a textbook with
 * 16 "第X章" headings plus 200 "一、" list items must split at the chapter level.
 * The first pattern in priority order with enough hits wins; otherwise the best
 * partial match (or the loose fallback) is used.
 */
export function detectChapterPattern(content: string): { source: string; count: number } {
  let best = { source: '', count: 0 }
  for (const source of CHAPTER_PATTERN_SOURCES) {
    const count = countMatches(content, source)
    if (count >= MIN_HEADINGS) return { source, count }
    if (count > best.count) best = { source, count }
  }
  if (best.count) return best
  const count = countMatches(content, FALLBACK_PATTERN)
  return count ? { source: FALLBACK_PATTERN, count } : { source: '', count: 0 }
}

/** Remove decorative separators and collapse blank runs; no semantic rewriting. */
export function cleanNovelText(raw: string, customChars: string[] = []): string {
  // One pass for line endings and separator runs: each full-string replace allocates
  // another copy of the whole novel, so splitting these into three passes tripled
  // the transient memory during scans of large books.
  let content = raw.replace(/\r\n?|[-=]{10,}/g, (match) => (match[0] === '\r' ? '\n' : ''))
  for (const char of customChars) {
    if (char) content = content.split(char).join('')
  }
  content = content.replace(/\n\s*\n\s*\n+/g, '\n\n\n')
  return content.trim()
}

export function splitChapters(content: string): ChapterMeta[] {
  const { source, count } = detectChapterPattern(content)
  if (!count || !source) {
    return [{ index: 0, title: '全文', start: 0, end: content.length, chars: content.length }]
  }

  const matches = [...content.matchAll(new RegExp(source, 'gm'))]
  const chapters: ChapterMeta[] = []
  const preludeEnd = matches[0].index ?? 0
  if (content.slice(0, preludeEnd).trim().length > 20) {
    chapters.push({
      index: 0,
      title: '卷首',
      start: 0,
      end: preludeEnd,
      chars: preludeEnd,
    })
  }

  for (let i = 0; i < matches.length; i++) {
    const start = matches[i].index ?? 0
    const end = i + 1 < matches.length ? matches[i + 1].index ?? content.length : content.length
    const title = chapterTitleOf(matches[i][0] || '') || `第${i + 1}章`
    chapters.push({ index: chapters.length, title, start, end, chars: end - start })
  }
  return chapters
}

const MARKER = /第\s*([零一二三四五六七八九十百千万0-9]+)\s*([章回卷节集部篇])/g
const VOLUME_PREFIX = /^卷\s*([零一二三四五六七八九十百千万0-9]+)/

/** Sentence punctuation means the rest of the line is body text, not a chapter title. */
const SENTENCE_PUNCT = /[，。！？；、,.!?;…—]/
const TITLE_MAX = 30

/**
 * Text between the heading marker and the body: strip brackets/colons, then keep
 * it as the title only when it is short and punctuation-free. A heading line that
 * runs straight into a paragraph (e.g. "第一章：恶梦的初临作为…，再加上…") keeps
 * only "第一章"; the line itself stays inside the chapter body either way.
 * Lines that pack several markers ("第一卷 七玄门风云 第一章 山边小村") are titled
 * after the last marker, so the chapter title is not pushed out by the volume name.
 */
export function chapterTitleOf(line: string): string {
  const text = line.trim()
  if (!text) return ''

  const markers = [...text.matchAll(MARKER)]
  let head: string
  let rest: string
  if (markers.length) {
    const last = markers[markers.length - 1]
    head = `第${last[1]}${last[2]}`
    rest = text.slice((last.index ?? 0) + last[0].length)
  } else {
    const volume = text.match(VOLUME_PREFIX)
    if (!volume) return text
    head = `卷${volume[1]}`
    rest = text.slice(volume[0].length)
  }

  const title = rest.replace(/^[\s\]】）):：、.．\-—]+/, '').trim()
  if (title && title.length <= TITLE_MAX && !SENTENCE_PUNCT.test(title)) return `${head} ${title}`
  return head
}
