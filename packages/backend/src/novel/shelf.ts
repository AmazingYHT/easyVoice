import { listIndexedBooks } from './storage'
import type { BookSummary } from './types'

export interface ShelfFolder {
  name: string
  /** every book below this subfolder, not only direct children */
  count: number
}

export interface ShelfPage {
  /** one page of book cards */
  items: BookSummary[]
  /** one page of subfolder cards; folders come before books in the paging order */
  folders: ShelfFolder[]
  /** folders + books in the current view, i.e. the pagination total */
  total: number
  /** books inside the current view (a folder counts every book below it) */
  scopeBooks: number
  /** every book on the shelf, for "清空书架" and the empty state */
  totalAll: number
}

export interface ShelfQuery {
  folder?: string
  q?: string
  offset?: number
  limit?: number
}

const DEFAULT_LIMIT = 96
const MAX_LIMIT = 500

function segmentsOf(book: BookSummary): string[] {
  return book.relPath ? book.relPath.split(/[\\/]/).filter(Boolean) : []
}

function hasPrefix(segments: string[], prefix: string[]): boolean {
  return prefix.every((segment, index) => segments[index] === segment)
}

/**
 * One page of the shelf for `folder` (relPath segments joined by "/"). Subfolder cards
 * and book cards share one pagination window (folders first), so a folder tree with
 * thousands of branches stays a page of ~96 cards. A keyword searches the whole library
 * and returns books only.
 */
export async function queryShelf(query: ShelfQuery = {}): Promise<ShelfPage> {
  const books = await listIndexedBooks()
  const folder = (query.folder ?? '').split(/[\\/]/).filter(Boolean)
  const keyword = (query.q ?? '').trim().toLowerCase()
  const offset = Math.max(0, Math.floor(query.offset ?? 0))
  const limit = Math.min(MAX_LIMIT, Math.max(1, Math.floor(query.limit ?? DEFAULT_LIMIT)))

  let matches: BookSummary[]
  let folderCards: ShelfFolder[] = []

  if (keyword) {
    matches = books.filter(
      (book) =>
        book.title.toLowerCase().includes(keyword) ||
        (book.author || '').toLowerCase().includes(keyword) ||
        (book.relPath || '').toLowerCase().includes(keyword)
    )
  } else {
    matches = books.filter((book) => {
      if (book.source !== 'scan') return folder.length === 0
      // Records from older builds have no relPath; show them at the library root.
      if (!book.relPath) return folder.length === 0
      const segments = segmentsOf(book)
      return segments.length === folder.length + 1 && hasPrefix(segments, folder)
    })
    const counts = new Map<string, number>()
    for (const book of books) {
      if (book.source !== 'scan' || !book.relPath) continue
      const segments = segmentsOf(book)
      if (segments.length <= folder.length + 1 || !hasPrefix(segments, folder)) continue
      const next = segments[folder.length]
      counts.set(next, (counts.get(next) || 0) + 1)
    }
    for (const [name, count] of counts) folderCards.push({ name, count })
    folderCards.sort((a, b) => a.name.localeCompare(b.name, 'zh-Hans-CN'))
  }

  const folderPage = folderCards.slice(offset, offset + limit)
  const bookOffset = Math.max(0, offset - folderCards.length)
  const bookLimit = limit - folderPage.length

  return {
    items: matches.slice(bookOffset, bookOffset + bookLimit),
    folders: folderPage,
    total: folderCards.length + matches.length,
    scopeBooks: matches.length + folderCards.reduce((sum, card) => sum + card.count, 0),
    totalAll: books.length,
  }
}
