import path from 'path'
import { listLibrarySources } from './library'
import { listIndexedBooks } from './storage'
import type { BookSummary } from './types'

export interface ShelfFolder {
  name: string
  /** every book below this subfolder, not only direct children */
  count: number
}

/** A scan root (or the virtual upload shelf) shown on the shelf home page. */
export interface ShelfSource {
  /** absolute directory for scan roots, or the virtual key for uploads / leftovers */
  key: string
  name: string
  path?: string
  count: number
  isDefault?: boolean
  kind: 'library' | 'upload' | 'other'
}

export type ShelfBook = BookSummary & { shelfKey?: string; shelfName?: string }

export interface ShelfPage {
  /** one page of book cards */
  items: ShelfBook[]
  /** one page of subfolder cards; folders come before books in the paging order */
  folders: ShelfFolder[]
  /** one page of shelf cards when browsing the home page, otherwise the full shelf list */
  shelves: ShelfSource[]
  /** shelves (home page) or folders + books (inside a shelf) — the pagination total */
  total: number
  /** books inside the current view (a folder counts every book below it) */
  scopeBooks: number
  /** every book on the shelf, for "清空书架" and the empty state */
  totalAll: number
}

export interface ShelfQuery {
  /** scan root path or virtual shelf key; empty means the shelf home page */
  shelf?: string
  folder?: string
  q?: string
  offset?: number
  limit?: number
}

const DEFAULT_LIMIT = 96
const MAX_LIMIT = 500
export const UPLOAD_SHELF = '__upload__'
const OTHER_SHELF = '__other__'
const UPLOAD_SHELF_NAME = '导入书籍'
const OTHER_SHELF_NAME = '其他来源'

function segmentsOf(book: BookSummary): string[] {
  return book.relPath ? book.relPath.split(/[\\/]/).filter(Boolean) : []
}

function hasPrefix(segments: string[], prefix: string[]): boolean {
  return prefix.every((segment, index) => segments[index] === segment)
}

function isUnder(child: string, parent: string): boolean {
  const rel = path.relative(path.resolve(parent), path.resolve(child))
  return !!rel && !rel.startsWith('..') && !path.isAbsolute(rel)
}

interface ShelfRegistry {
  shelves: ShelfSource[]
  shelfKeyOf: Map<string, string>
  shelfNameOf: Map<string, string>
}

/**
 * Assign every book to exactly one shelf. Nested scan roots resolve to the deepest
 * matching directory, so a book is never counted twice. Uploaded books get their own
 * shelf and scanned files that no longer sit under a known root fall back to "其他来源".
 */
async function buildRegistry(books: BookSummary[]): Promise<ShelfRegistry> {
  const sources = (await listLibrarySources()).map((dir, index) => ({
    key: dir,
    name: path.basename(dir) || dir,
    path: dir,
    count: 0,
    isDefault: index === 0,
    kind: 'library' as const,
  }))
  const deepestFirst = [...sources].sort((a, b) => b.key.length - a.key.length)
  const counts = new Map<string, number>()
  const shelfKeyOf = new Map<string, string>()

  for (const book of books) {
    let key = UPLOAD_SHELF
    if (book.source === 'scan') {
      const match = book.filePath ? deepestFirst.find((source) => isUnder(book.filePath as string, source.key)) : undefined
      key = match ? match.key : OTHER_SHELF
    }
    shelfKeyOf.set(book.id, key)
    counts.set(key, (counts.get(key) || 0) + 1)
  }

  const shelves: ShelfSource[] = sources.map((source) => ({
    ...source,
    count: counts.get(source.key) || 0,
  }))
  shelves.push({ key: UPLOAD_SHELF, name: UPLOAD_SHELF_NAME, count: counts.get(UPLOAD_SHELF) || 0, kind: 'upload' })
  if (counts.get(OTHER_SHELF)) {
    shelves.push({ key: OTHER_SHELF, name: OTHER_SHELF_NAME, count: counts.get(OTHER_SHELF) as number, kind: 'other' })
  }

  return {
    shelves,
    shelfKeyOf,
    shelfNameOf: new Map(shelves.map((shelf) => [shelf.key, shelf.name])),
  }
}

/**
 * The shelf home page lists one card per scan root plus the upload shelf. Inside a shelf,
 * the folder browser and book paging only see that directory's books. A keyword always
 * searches across every shelf and returns books only, tagged with their shelf name.
 */
export async function queryShelf(query: ShelfQuery = {}): Promise<ShelfPage> {
  const books = await listIndexedBooks()
  const { shelves, shelfKeyOf, shelfNameOf } = await buildRegistry(books)
  const keyword = (query.q ?? '').trim().toLowerCase()
  const shelfKey = (query.shelf ?? '').trim()
  const folder = shelfKey ? (query.folder ?? '').split(/[\\/]/).filter(Boolean) : []
  const offset = Math.max(0, Math.floor(query.offset ?? 0))
  const limit = Math.min(MAX_LIMIT, Math.max(1, Math.floor(query.limit ?? DEFAULT_LIMIT)))

  const decorate = (items: BookSummary[]): ShelfBook[] =>
    items.map((book) => {
      const key = shelfKeyOf.get(book.id) || UPLOAD_SHELF
      return { ...book, shelfKey: key, shelfName: shelfNameOf.get(key) }
    })

  if (keyword) {
    const matches = books.filter(
      (book) =>
        book.title.toLowerCase().includes(keyword) ||
        (book.author || '').toLowerCase().includes(keyword) ||
        (book.relPath || '').toLowerCase().includes(keyword)
    )
    return {
      items: decorate(matches.slice(offset, offset + limit)),
      folders: [],
      shelves,
      total: matches.length,
      scopeBooks: matches.length,
      totalAll: books.length,
    }
  }

  if (!shelfKey) {
    return {
      items: [],
      folders: [],
      shelves: shelves.slice(offset, offset + limit),
      total: shelves.length,
      scopeBooks: books.length,
      totalAll: books.length,
    }
  }

  if (!shelves.some((shelf) => shelf.key === shelfKey)) {
    return { items: [], folders: [], shelves, total: 0, scopeBooks: 0, totalAll: books.length }
  }

  const inShelf = books.filter((book) => shelfKeyOf.get(book.id) === shelfKey)
  const matches = inShelf.filter((book) => {
    if (shelfKey === UPLOAD_SHELF) return folder.length === 0
    if (book.source !== 'scan' || !book.relPath) return folder.length === 0
    const segments = segmentsOf(book)
    return segments.length === folder.length + 1 && hasPrefix(segments, folder)
  })

  const folderCards: ShelfFolder[] = []
  if (shelfKey !== UPLOAD_SHELF) {
    const counts = new Map<string, number>()
    for (const book of inShelf) {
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
    items: decorate(matches.slice(bookOffset, bookOffset + bookLimit)),
    folders: folderPage,
    shelves,
    total: folderCards.length + matches.length,
    scopeBooks: matches.length + folderCards.reduce((sum, card) => sum + card.count, 0),
    totalAll: books.length,
  }
}
