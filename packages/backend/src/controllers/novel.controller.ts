import { Request, Response } from 'express'
import path from 'path'
import fs from 'fs/promises'
import { AUDIO_DIR, NOVEL_OUTPUT_DIR } from '../config'
import { getChannel, isNovelChannel, listNovelChannels } from '../novel/channels'
import { createBook, deleteBook, listBooks, readBook, readChapter } from '../novel/storage'
import {
  addLibrarySource,
  clearExcluded,
  excludeScanPath,
  getLibraryInfo,
  removeLibrarySource,
  scanLibrary,
} from '../novel/library'
import { novelJobManager } from '../novel/jobManager'
import type { NovelJob, NovelOutput } from '../novel/types'

function ok(res: Response, data: unknown): void {
  res.json({ success: true, code: 200, data })
}

function fail(res: Response, err: unknown, status = 400): void {
  const message = err instanceof Error ? err.message : String(err)
  res.status(status).json({ success: false, code: status, message })
}

function statusOf(err: unknown): number {
  return (err as NodeJS.ErrnoException)?.code === 'ENOENT' ? 404 : 400
}

function prosody(value: unknown, fallback: string, pattern: RegExp): string {
  return typeof value === 'string' && pattern.test(value) ? value : fallback
}

export function listChannels(_req: Request, res: Response): void {
  const channels = listNovelChannels().map((channel) => {
    const copy = { ...channel }
    delete copy.synthesisKey
    return copy
  })
  ok(res, channels)
}

export function getNovelConfigHandler(_req: Request, res: Response): void {
  ok(res, { outputDir: NOVEL_OUTPUT_DIR })
}

export async function listBooksHandler(_req: Request, res: Response): Promise<void> {
  try {
    ok(res, await listBooks())
  } catch (err) {
    fail(res, err, statusOf(err))
  }
}

export async function getLibraryHandler(_req: Request, res: Response): Promise<void> {
  try {
    ok(res, await getLibraryInfo())
  } catch (err) {
    fail(res, err, statusOf(err))
  }
}

export async function addLibrarySourceHandler(req: Request, res: Response): Promise<void> {
  try {
    ok(res, await addLibrarySource(req.body?.path))
  } catch (err) {
    fail(res, err, statusOf(err))
  }
}

export async function removeLibrarySourceHandler(req: Request, res: Response): Promise<void> {
  try {
    const { info, removedBooks } = await removeLibrarySource(req.body?.path ?? req.query.path)
    for (const bookId of removedBooks) await novelJobManager.removeForBook(bookId)
    ok(res, { info, removed: removedBooks.length })
  } catch (err) {
    fail(res, err, statusOf(err))
  }
}

export async function scanLibraryHandler(req: Request, res: Response): Promise<void> {
  try {
    ok(res, await scanLibrary(typeof req.body?.path === 'string' ? req.body.path : undefined))
  } catch (err) {
    fail(res, err, statusOf(err))
  }
}

export async function clearExcludedHandler(_req: Request, res: Response): Promise<void> {
  try {
    ok(res, { cleared: await clearExcluded() })
  } catch (err) {
    fail(res, err, statusOf(err))
  }
}

export async function createBookHandler(req: Request, res: Response): Promise<void> {
  try {
    const { title, text, customChars } = req.body ?? {}
    if (typeof text !== 'string' || !text.trim()) return fail(res, '请提供文本内容')
    if (text.length > 8_000_000) return fail(res, '文本过大，请先拆分后再导入')
    const chars = Array.isArray(customChars) ? customChars.filter((char) => typeof char === 'string') : []
    const book = await createBook(typeof title === 'string' ? title : '', text, chars)
    const { chapters: _chapters, ...summary } = book
    ok(res, summary)
  } catch (err) {
    fail(res, err, statusOf(err))
  }
}

export async function getBookHandler(req: Request, res: Response): Promise<void> {
  try {
    ok(res, await readBook(req.params.id))
  } catch (err) {
    fail(res, err, statusOf(err))
  }
}

export async function getChapterHandler(req: Request, res: Response): Promise<void> {
  try {
    const index = Number(req.params.index)
    if (!Number.isInteger(index) || index < 0) return fail(res, '章节序号不合法')
    ok(res, await readChapter(req.params.id, index))
  } catch (err) {
    fail(res, err, statusOf(err))
  }
}

export async function deleteBookHandler(req: Request, res: Response): Promise<void> {
  try {
    const book = await readBook(req.params.id)
    await novelJobManager.removeForBook(book.id)
    // Scan books are only removed from the shelf; the source .txt stays untouched and
    // is excluded so the next scan does not put it back.
    if (book.source === 'scan' && book.filePath) await excludeScanPath(book.filePath)
    await deleteBook(book.id)
    ok(res, { id: book.id })
  } catch (err) {
    fail(res, err, statusOf(err))
  }
}

export async function createJobHandler(req: Request, res: Response): Promise<void> {
  try {
    const book = await readBook(req.params.id)
    const body = req.body ?? {}

    const channelKey = String(body.channel ?? 'easyvoice')
    if (!isNovelChannel(channelKey)) return fail(res, '不支持的语音渠道')
    const channel = getChannel(channelKey) as NonNullable<ReturnType<typeof getChannel>>

    const requestedVoice = typeof body.voice === 'string' ? body.voice : ''
    const voice = channel.voices.some((item) => item.id === requestedVoice)
      ? requestedVoice
      : channel.defaultVoice
    const chaptersPerFile = Number(body.chaptersPerFile)
    const chapterIndices = Array.isArray(body.chapterIndices)
      ? body.chapterIndices.map(Number).filter(Number.isInteger)
      : undefined
    const customOutput = typeof body.outputDir === 'string' ? body.outputDir.trim().slice(0, 300) : ''

    const job = await novelJobManager.createJob(book, {
      channel: channelKey,
      voice,
      rate: prosody(body.rate, '+0%', /^[+-]\d{1,3}%$/),
      pitch: prosody(body.pitch, '+0Hz', /^[+-]\d{1,3}Hz$/),
      volume: prosody(body.volume, '+0%', /^[+-]\d{1,3}%$/),
      chaptersPerFile: Number.isFinite(chaptersPerFile) ? chaptersPerFile : 1,
      chapterIndices,
      outputDir: customOutput || undefined,
    })
    ok(res, job)
  } catch (err) {
    fail(res, err, statusOf(err))
  }
}

export function listJobsHandler(req: Request, res: Response): void {
  const bookId = typeof req.query.bookId === 'string' ? req.query.bookId : undefined
  ok(res, novelJobManager.list(bookId))
}

export function getJobHandler(req: Request, res: Response): void {
  const job = novelJobManager.get(req.params.id)
  if (!job) return fail(res, '任务不存在', 404)
  ok(res, job)
}

export async function cancelJobHandler(req: Request, res: Response): Promise<void> {
  await novelJobManager.init()
  const job = await novelJobManager.cancel(req.params.id)
  if (!job) return fail(res, '任务不存在', 404)
  ok(res, job)
}

export async function deleteJobHandler(req: Request, res: Response): Promise<void> {
  try {
    const removed = await novelJobManager.remove(req.params.id)
    if (!removed) return fail(res, '任务不存在', 404)
    ok(res, { id: req.params.id })
  } catch (err) {
    fail(res, err, 400)
  }
}

export async function clearFinishedJobsHandler(req: Request, res: Response): Promise<void> {
  try {
    const bookId = typeof req.query.bookId === 'string' ? req.query.bookId : undefined
    const removed = await novelJobManager.clearFinished(bookId)
    ok(res, { removed })
  } catch (err) {
    fail(res, err, statusOf(err))
  }
}

function resolveOutputPath(job: NovelJob, output: NovelOutput): string | null {
  if (output.path) {
    const filePath = path.resolve(output.path)
    return path.basename(filePath) === output.name && /\.mp3$/i.test(filePath) ? filePath : null
  }
  // Jobs generated before output folders moved to <project>/novel-output.
  const root = path.resolve(AUDIO_DIR, 'novel', job.bookId, job.id)
  const filePath = path.resolve(root, output.name)
  return filePath.startsWith(root + path.sep) ? filePath : null
}

function findOutput(req: Request, res: Response): { job: NovelJob; output: NovelOutput; filePath: string } | null {
  const job = novelJobManager.get(req.params.id)
  if (!job) {
    fail(res, '任务不存在', 404)
    return null
  }
  const output = job.outputs[Number(req.params.index)]
  if (!output) {
    fail(res, '音频文件不存在', 404)
    return null
  }
  const filePath = resolveOutputPath(job, output)
  if (!filePath) {
    fail(res, '非法文件路径')
    return null
  }
  return { job, output, filePath }
}

export async function downloadOutputHandler(req: Request, res: Response): Promise<void> {
  try {
    const found = findOutput(req, res)
    if (!found) return
    await fs.access(found.filePath)
    res.download(found.filePath, found.output.name)
  } catch (err) {
    fail(res, err, statusOf(err))
  }
}

export async function streamOutputHandler(req: Request, res: Response): Promise<void> {
  try {
    const found = findOutput(req, res)
    if (!found) return
    await fs.access(found.filePath)
    res.sendFile(found.filePath, { headers: { 'Content-Type': 'audio/mpeg' } })
  } catch (err) {
    fail(res, err, statusOf(err))
  }
}
