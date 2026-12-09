import fs from 'fs/promises'
import path from 'path'
import os from 'os'
import { deflateRawSync } from 'zlib'

jest.mock('../src/config', () => {
  const os = jest.requireActual('os') as typeof import('os')
  const path = jest.requireActual('path') as typeof import('path')
  const fs = jest.requireActual('fs') as typeof import('fs')
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'easyvoice-scan-'))
  return {
    config: { port: 0 },
    AUDIO_DIR: path.join(root, 'audio'),
    AUDIO_CACHE_DIR: path.join(root, 'audio', '.cache'),
    PUBLIC_DIR: path.join(root, 'public'),
    NOVEL_DIR: root,
    NOVEL_LIBRARY_DIR: path.join(root, 'library'),
    NOVEL_OUTPUT_DIR: path.join(root, 'output'),
    APP_ROOT: root,
  }
})

import { NOVEL_DIR } from '../src/config'
import { scanBookId, listIndexedBooks } from '../src/novel/storage'
import { addLibrarySource, excludeScanPaths, listExcluded, scanLibrary } from '../src/novel/library'

const crcTable = (() => {
  const table = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    table[n] = c >>> 0
  }
  return table
})()

function crc32(buf: Buffer): number {
  let crc = 0xffffffff
  for (const byte of buf) crc = crcTable[(crc ^ byte) & 0xff] ^ (crc >>> 8)
  return (crc ^ 0xffffffff) >>> 0
}

/** Minimal stored/deflated zip writer, enough for the archive scanner. */
function makeZip(entries: Record<string, string>): Buffer {
  const locals: Buffer[] = []
  const centrals: Buffer[] = []
  let offset = 0
  for (const [name, text] of Object.entries(entries)) {
    const raw = Buffer.from(text, 'utf8')
    const data = deflateRawSync(raw)
    const nameBuf = Buffer.from(name, 'utf8')
    const crc = crc32(raw)
    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(20, 4)
    local.writeUInt16LE(0x0800, 6)
    local.writeUInt16LE(8, 8)
    local.writeUInt32LE(crc, 14)
    local.writeUInt32LE(data.length, 18)
    local.writeUInt32LE(raw.length, 22)
    local.writeUInt16LE(nameBuf.length, 26)
    locals.push(local, nameBuf, data)

    const central = Buffer.alloc(46)
    central.writeUInt32LE(0x02014b50, 0)
    central.writeUInt16LE(20, 4)
    central.writeUInt16LE(20, 6)
    central.writeUInt16LE(0x0800, 8)
    central.writeUInt16LE(8, 10)
    central.writeUInt32LE(crc, 16)
    central.writeUInt32LE(data.length, 20)
    central.writeUInt32LE(raw.length, 24)
    central.writeUInt16LE(nameBuf.length, 28)
    central.writeUInt32LE(offset, 42)
    centrals.push(central, nameBuf)

    offset += 30 + nameBuf.length + data.length
  }
  const centralBuf = Buffer.concat(centrals)
  const eocd = Buffer.alloc(22)
  eocd.writeUInt32LE(0x06054b50, 0)
  const count = Object.keys(entries).length
  eocd.writeUInt16LE(count, 8)
  eocd.writeUInt16LE(count, 10)
  eocd.writeUInt32LE(centralBuf.length, 12)
  eocd.writeUInt32LE(offset, 16)
  return Buffer.concat([...locals, centralBuf, eocd])
}

describe('library scan of archive entries', () => {
  const sourceDir = path.join(NOVEL_DIR, 'shelf')
  const zipPath = path.join(sourceDir, 'books.zip')
  const novel = (title: string) => `第一章 ${title}\n\n这是${title}的正文内容。\n`

  beforeAll(async () => {
    await fs.mkdir(sourceDir, { recursive: true })
    await addLibrarySource(sourceDir)
  })

  afterAll(async () => {
    await fs.rm(NOVEL_DIR, { recursive: true, force: true })
  })

  it('drops entries deleted inside an archive on rescan', async () => {
    await fs.writeFile(zipPath, makeZip({ 'a.txt': novel('甲'), 'b.txt': novel('乙') }))
    const first = await scanLibrary()
    expect(first.added).toBe(2)
    expect((await listIndexedBooks()).map((book) => book.id).sort()).toEqual(
      [scanBookId(`${zipPath}\u0001a.txt`), scanBookId(`${zipPath}\u0001b.txt`)].sort()
    )

    await fs.writeFile(zipPath, makeZip({ 'a.txt': novel('甲'), 'c.txt': novel('丙') }))
    const second = await scanLibrary()
    expect(second.added).toBe(1)
    expect(second.removed).toBe(1)
    expect((await listIndexedBooks()).map((book) => book.id).sort()).toEqual(
      [scanBookId(`${zipPath}\u0001a.txt`), scanBookId(`${zipPath}\u0001c.txt`)].sort()
    )
  })

  it('marks removed archive entries missing in the restore list once deleted inside the archive', async () => {
    await fs.writeFile(zipPath, makeZip({ 'a.txt': novel('甲'), 'b.txt': novel('乙') }))
    await scanLibrary()
    await excludeScanPaths([{ filePath: zipPath, archiveEntry: 'b.txt' }])
    const excludedKey = (await listExcluded()).find((book) => book.path.endsWith('\u0001b.txt'))
    expect(excludedKey?.exists).toBe(true)

    await fs.writeFile(zipPath, makeZip({ 'a.txt': novel('甲') }))
    const gone = (await listExcluded()).find((book) => book.path.endsWith('\u0001b.txt'))
    expect(gone?.exists).toBe(false)
  })
})
