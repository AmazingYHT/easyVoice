import { createExtractorFromData } from 'node-unrar-js'
import { openZip, readZipEntry } from './epub'
import type { BookFormat } from './types'

/** Archive handling shared by library scans and browser uploads. */

export type ArchiveKind = 'zip' | 'rar'

export interface ArchiveNovel {
  /** POSIX path of the novel inside the archive */
  entry: string
  format: Extract<BookFormat, 'txt' | 'epub' | 'pdf' | 'mobi'>
  size: number
}

const NOVEL_ENTRY = /\.(txt|epub|pdf|mobi)$/i
const MAX_INNER_SIZE = 50 * 1024 * 1024
const MAX_NOVELS = 1000

function entryFormat(name: string): ArchiveNovel['format'] {
  const ext = name.slice(name.lastIndexOf('.')).toLowerCase()
  if (ext === '.epub') return 'epub'
  if (ext === '.pdf') return 'pdf'
  if (ext === '.mobi') return 'mobi'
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
  return buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength) as ArrayBuffer
}

function rarError(err: unknown): Error {
  const message = err instanceof Error ? err.message : String(err)
  return new Error(`无法解压 RAR 文件：${message}`)
}

function zipNovels(buffer: Buffer): ArchiveNovel[] {
  const novels: ArchiveNovel[] = []
  for (const [name, entry] of openZip(buffer)) {
    if (novels.length >= MAX_NOVELS) break
    if (!isNovelEntry(name) || entry.size <= 0 || entry.size > MAX_INNER_SIZE) continue
    novels.push({ entry: name, format: entryFormat(name), size: entry.size })
  }
  return novels
}

/** Novel entries (txt/epub) inside a zip/rar, in archive order. */
export async function listArchiveNovels(buffer: Buffer, kind: ArchiveKind): Promise<ArchiveNovel[]> {
  if (kind === 'zip') return zipNovels(buffer)

  const extractor = await createExtractorFromData({ data: toArrayBuffer(buffer) })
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
}

/** Raw bytes of one novel entry inside a zip/rar. */
export async function readArchiveNovel(
  buffer: Buffer,
  kind: ArchiveKind,
  entryName: string
): Promise<Buffer> {
  if (kind === 'zip') {
    const found = readZipEntry(buffer, openZip(buffer), entryName)
    if (!found) throw new Error(`压缩包中不存在：${entryName}`)
    return found
  }

  const extractor = await createExtractorFromData({ data: toArrayBuffer(buffer) })
  try {
    const target = entryName.toLowerCase()
    for (const file of extractor.extract({ files: [entryName] }).files) {
      if (file.fileHeader.name.toLowerCase() === target && file.extraction) {
        return Buffer.from(file.extraction)
      }
    }
  } catch (err) {
    throw rarError(err)
  }
  throw new Error(`压缩包中不存在：${entryName}`)
}
