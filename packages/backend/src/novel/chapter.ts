import type { ChapterMeta } from './types'

const CHAPTER_PATTERN_SOURCES = [
  '^\\s*第\\s*[零一二三四五六七八九十百千万0-9]+\\s*[章回卷节集部篇].*$',
  '^\\s*第\\s*[0-9]+\\s*[章回卷节集部篇].*$',
  '^\\s*[零一二三四五六七八九十百千万0-9]+\\s*、.*$',
  '^\\s*Chapter\\s+\\d+.*$',
  '^\\s*卷\\s*[零一二三四五六七八九十百千万0-9]+.*$',
  '^\\s*(序言|前言|引言|楔子|尾声|后记|番外|目录|正文)$',
]

const FALLBACK_PATTERN = '^.*第\\s*[零一二三四五六七八九十百千万0-9]+\\s*章.*$'

function countMatches(content: string, source: string, flags = 'gm'): number {
  return [...content.matchAll(new RegExp(source, flags))].length
}

/** Pick the pattern that matches the most chapter headings (ported from clean_novel.py). */
export function detectChapterPattern(content: string): { source: string; count: number } {
  let bestSource = ''
  let bestCount = 0
  for (const source of CHAPTER_PATTERN_SOURCES) {
    const count = countMatches(content, source)
    if (count > bestCount) {
      bestCount = count
      bestSource = source
    }
  }
  if (!bestCount) {
    const count = countMatches(content, FALLBACK_PATTERN)
    if (count) return { source: FALLBACK_PATTERN, count }
  }
  return { source: bestSource, count: bestCount }
}

/** Remove decorative separators and collapse blank runs; no semantic rewriting. */
export function cleanNovelText(raw: string, customChars: string[] = []): string {
  let content = raw.replace(/\r\n?/g, '\n')
  content = content.replace(/={10,}/g, '').replace(/-{10,}/g, '').replace(/[-=]{10,}/g, '')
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
    const title = (matches[i][0] || '').trim() || `第${i + 1}章`
    chapters.push({ index: chapters.length, title, start, end, chars: end - start })
  }
  return chapters
}
