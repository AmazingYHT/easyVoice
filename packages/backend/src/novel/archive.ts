import { createExtractorFromData } from 'node-unrar-js'
import { openZip, readZipEntry } from './epub'
import type { ZipEntry } from './epub'
import type { BookFormat } from './types'

/** Archive handling shared by library scans and browser uploads. */

export type ArchiveKind = 'zip' | 'rar'

export interface ArchiveNovel {
  /** POSIX path of the novel inside the archive */
  entry: string
  format: Extract<BookFormat, 'txt' | 'epub' | 'pdf' | 'mobi' | 'docx' | 'doc' | 'chm'>
  size: number
}

const NOVEL_ENTRY = /\.(txt|epub|pdf|mobi|docx|doc|chm)$/i
const MAX_INNER_SIZE = 50 * 1024 * 1024
/** Hitting this cap truncates the listing, so a missing entry does not mean deleted. */
export const MAX_NOVELS = 1000

function entryFormat(name: string): ArchiveNovel['format'] {
  const ext = name.slice(name.lastIndexOf('.')).toLowerCase()
  if (ext === '.epub') return 'epub'
  if (ext === '.pdf') return 'pdf'
  if (ext === '.mobi') return 'mobi'
  if (ext === '.docx') return 'docx'
  if (ext === '.doc') return 'doc'
  if (ext === '.chm') return 'chm'
  return 'txt'
}

export function archiveKindOf(fileName: string): ArchiveKind | null {
  if (/\.zip$/i.test(fileName)) return 'zip'
  if (/\.rar$/i.test(fileName)) return 'rar'
  return null
}

export function looksLikeArchive(buffer: Buffer, kind: ArchiveKind): boolean {
  if (kind === 'zip') return buffer.length >= 4 && buffer.readUInt32LE(0) === 0x04034b50
  // RAR4: "Rar!\x1a\x07\x00", RAR5: "Rar!\x1a\x07\x01\x00"
  const signature = buffer.subarray(0, 7)
  return (
    signature.length === 7 &&
    signature[0] === 0x52 &&
    signature[1] === 0x61 &&
    signature[2] === 0x72 &&
    signature[3] === 0x21 &&
    signature[4] === 0x1a &&
    signature[5] === 0x07 &&
    (signature[6] === 0x00 || signature[6] === 0x01)
  )
}

function isNovelEntry(name: string): boolean {
  if (!NOVEL_ENTRY.test(name) || name.endsWith('/')) return false
  if (name.startsWith('__MACOSX/')) return false
  if (name.split('/').some((segment) => !segment || segment.startsWith('.'))) return false
  return true
}

function toArrayBuffer(buffer: Buffer): ArrayBuffer {
  // readFile allocates a dedicated ArrayBuffer for large files; reuse it instead of
  // copying the whole archive again (only pooled small buffers need the slice).
  if (buffer.byteOffset === 0 && buffer.byteLength === buffer.buffer.byteLength) {
    return buffer.buffer as ArrayBuffer
  }
  return buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength) as ArrayBuffer
}

function rarError(err: unknown): Error {
  const message = err instanceof Error ? err.message : String(err)
  return new Error(`无法解压 RAR 文件：${message}`)
}

function zipNovels(entries: Map<string, ZipEntry>): ArchiveNovel[] {
  const novels: ArchiveNovel[] = []
  for (const [name, entry] of entries) {
    if (novels.length >= MAX_NOVELS) break
    if (!isNovelEntry(name) || entry.size <= 0 || entry.size > MAX_INNER_SIZE) continue
    novels.push({ entry: name, format: entryFormat(name), size: entry.size })
  }
  return novels
}

/**
 * An archive opened once. Zip entries are cheap either way, but a RAR is copied
 * into WASM memory when the extractor is created — building one per entry made
 * scanning a multi-novel rar copy the whole archive dozens of times.
 */
export interface ArchiveReader {
  /** Novel entries (txt/epub/pdf/mobi) in archive order. */
  list(): Promise<ArchiveNovel[]>
  /** Raw bytes of one novel entry. */
  read(entryName: string): Promise<Buffer>
}

export async function openArchive(buffer: Buffer, kind: ArchiveKind): Promise<ArchiveReader> {
  if (kind === 'zip') {
    const entries = openZip(buffer)
    return {
      list: async () => zipNovels(entries),
      read: async (entryName) => {
        const found = readZipEntry(buffer, entries, entryName)
        if (!found) throw new Error(`压缩包中不存在：${entryName}`)
        return found
      },
    }
  }

  const extractor = await createExtractorFromData({ data: toArrayBuffer(buffer) })
  return {
    list: async () => {
      const novels: ArchiveNovel[] = []
      try {
        for (const header of extractor.getFileList().fileHeaders) {
          if (novels.length >= MAX_NOVELS) break
          if (header.flags.directory || header.flags.encrypted) continue
          if (!isNovelEntry(header.name) || header.unpSize <= 0 || header.unpSize > MAX_INNER_SIZE) continue
          novels.push({
            entry: header.name,
            format: entryFormat(header.name),
            size: header.unpSize,
          })
        }
      } catch (err) {
        throw rarError(err)
      }
      return novels
    },
    read: async (entryName) => {
      // The result iterator drives the WASM decompressor: returning early leaves the
      // extractor mid-operation and the next read fails with "File read error", so the
      // whole iteration must be drained before returning.
      let found: Buffer | undefined
      try {
        const target = entryName.toLowerCase()
        for (const file of extractor.extract({ files: [entryName] }).files) {
          if (file.fileHeader.name.toLowerCase() === target && file.extraction) {
            found = Buffer.from(file.extraction)
          }
        }
      } catch (err) {
        throw rarError(err)
      }
      if (!found) throw new Error(`压缩包中不存在：${entryName}`)
      return found
    },
  }
}

/** Novel entries (txt/epub) inside a zip/rar, in archive order. */
export async function listArchiveNovels(buffer: Buffer, kind: ArchiveKind): Promise<ArchiveNovel[]> {
  return (await openArchive(buffer, kind)).list()
}

/** Raw bytes of one novel entry inside a zip/rar. */
export async function readArchiveNovel(
  buffer: Buffer,
  kind: ArchiveKind,
  entryName: string
): Promise<Buffer> {
  return (await openArchive(buffer, kind)).read(entryName)
}
