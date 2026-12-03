import fs from 'fs/promises'
import path from 'path'
import crypto from 'crypto'
import { AUDIO_DIR } from '../config'
import { logger } from '../utils/logger'
import { initNovelStorage, NOVEL_JOBS_DIR } from './storage'
import { NovelJobCancelled, resolveJobOutputDir, resolveOutputBase, runNovelJob } from './processor'
import { rememberOutputDir } from './outputDirs'
import type { BookDetail, ConvertOptions, NovelJob } from './types'

function nowIso(): string {
  return new Date().toISOString()
}

function jobFile(id: string): string {
  return path.join(NOVEL_JOBS_DIR, `${id}.json`)
}

class NovelJobManager {
  private jobs = new Map<string, NovelJob>()
  private queue: string[] = []
  private running = false
  private cancelFlags = new Set<string>()
  private initializing: Promise<void> | null = null

  async init(): Promise<void> {
    if (!this.initializing) {
      this.initializing = this.load()
    }
    await this.initializing
  }

  private async load(): Promise<void> {
    await initNovelStorage()
    const files = await fs.readdir(NOVEL_JOBS_DIR).catch(() => [] as string[])
    for (const file of files) {
      if (!file.endsWith('.json')) continue
      try {
        const job = JSON.parse(await fs.readFile(path.join(NOVEL_JOBS_DIR, file), 'utf8')) as NovelJob
        if (job.status === 'running' || job.status === 'queued') {
          job.status = 'interrupted'
          job.error = '服务重启，任务已中断，请重新发起生成'
          job.updatedAt = nowIso()
          await this.save(job)
        }
        this.jobs.set(job.id, job)
      } catch (err) {
        logger.warn(`读取小说任务失败 ${file}: ${(err as Error).message}`)
      }
    }
  }

  private async save(job: NovelJob): Promise<void> {
    await fs.writeFile(jobFile(job.id), JSON.stringify(job, null, 2), 'utf8')
  }

  async createJob(book: BookDetail, options: ConvertOptions): Promise<NovelJob> {
    await this.init()
    const selected = options.chapterIndices?.length
      ? options.chapterIndices
      : book.chapters.map((chapter) => chapter.index)
    const indices = [...new Set(selected)]
      .filter((index) => Number.isInteger(index) && index >= 0 && index < book.chapters.length)
      .sort((a, b) => a - b)
    if (!indices.length) throw new Error('请选择要生成音频的章节')

    const perFile = Math.max(1, Math.min(200, Math.floor(options.chaptersPerFile) || 1))
    const id = `j${Date.now().toString(36)}${crypto.randomBytes(4).toString('hex')}`
    const createdAt = nowIso()
    const job: NovelJob = {
      id,
      bookId: book.id,
      bookTitle: book.title,
      status: 'queued',
      createdAt,
      updatedAt: createdAt,
      progress: 0,
      totalChapters: indices.length,
      doneChapters: 0,
      chaptersPerFile: perFile,
      chapterIndices: indices,
      channel: options.channel,
      voice: options.voice,
      rate: options.rate,
      pitch: options.pitch,
      volume: options.volume,
      outputs: [],
      outputDir: resolveJobOutputDir(book.title, createdAt, options.outputDir, id),
      outputBase: options.outputDir ? resolveOutputBase(options.outputDir) : undefined,
    }
    this.jobs.set(job.id, job)
    await this.save(job)
    this.queue.push(job.id)
    void this.drain()
    return job
  }

  get(id: string): NovelJob | undefined {
    return this.jobs.get(id)
  }

  list(bookId?: string): NovelJob[] {
    return [...this.jobs.values()]
      .filter((job) => !bookId || job.bookId === bookId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
  }

  async cancel(id: string): Promise<NovelJob | undefined> {
    const job = this.jobs.get(id)
    if (!job) return undefined
    if (job.status === 'completed' || job.status === 'failed' || job.status === 'cancelled') return job

    if (job.status === 'queued') {
      this.queue = this.queue.filter((jobId) => jobId !== id)
      job.status = 'cancelled'
      job.updatedAt = nowIso()
      await this.save(job)
      return job
    }

    this.cancelFlags.add(id)
    job.current = '正在停止…'
    await this.save(job)
    return job
  }

  async removeForBook(bookId: string): Promise<void> {
    await this.removeForBooks([bookId])
  }

  /** Removes every job (with its outputs) for the given books in one pass. */
  async removeForBooks(bookIds: string[]): Promise<void> {
    await this.init()
    const ids = new Set(bookIds.filter((id) => /^[A-Za-z0-9_-]+$/.test(id)))
    if (!ids.size) return
    for (const job of [...this.jobs.values()]) {
      if (!ids.has(job.bookId)) continue
      if (job.status === 'running') this.cancelFlags.add(job.id)
      this.jobs.delete(job.id)
      this.queue = this.queue.filter((id) => id !== job.id)
      await fs.rm(jobFile(job.id), { force: true }).catch(() => undefined)
      if (job.outputDir && path.dirname(job.outputDir) !== job.outputDir) {
        await fs.rm(job.outputDir, { recursive: true, force: true }).catch(() => undefined)
      }
    }
    // Jobs created before output folders moved out of the audio dir.
    await Promise.all(
      [...ids].map((bookId) =>
        fs.rm(path.join(AUDIO_DIR, 'novel', bookId), { recursive: true, force: true }).catch(() => undefined)
      )
    )
  }

  /** Deletes a finished job record. Generated audio files stay in the output directory. */
  async remove(id: string): Promise<boolean> {
    const job = this.jobs.get(id)
    if (!job) return false
    if (job.status === 'running' || job.status === 'queued') throw new Error('请先取消任务，再删除记录')
    this.jobs.delete(id)
    this.queue = this.queue.filter((jobId) => jobId !== id)
    await fs.rm(jobFile(id), { force: true }).catch(() => undefined)
    return true
  }

  /** Clears finished job records, optionally only for one book. Output files are kept. */
  async clearFinished(bookId?: string): Promise<number> {
    await this.init()
    const targets = [...this.jobs.values()].filter(
      (job) => (!bookId || job.bookId === bookId) && job.status !== 'running' && job.status !== 'queued'
    )
    for (const job of targets) {
      this.jobs.delete(job.id)
      await fs.rm(jobFile(job.id), { force: true }).catch(() => undefined)
    }
    return targets.length
  }

  private async drain(): Promise<void> {
    if (this.running) return
    this.running = true
    try {
      while (this.queue.length) {
        const id = this.queue.shift() as string
        const job = this.jobs.get(id)
        if (!job || job.status !== 'queued') continue

        job.status = 'running'
        job.progress = 0
        job.doneChapters = 0
        job.current = '准备中…'
        job.outputs = []
        job.updatedAt = nowIso()
        await this.save(job)

        const hooks = {
          isCancelled: () => this.cancelFlags.has(job.id),
          update: async (patch: Partial<NovelJob>) => {
            // The book may have been deleted mid-run: stop persisting a removed job.
            if (this.jobs.get(job.id) !== job) return
            Object.assign(job, patch)
            job.updatedAt = nowIso()
            await this.save(job)
          },
        }

        try {
          job.outputs = await runNovelJob(job, hooks)
          job.status = this.cancelFlags.has(job.id) ? 'cancelled' : 'completed'
          job.progress = job.status === 'completed' ? 100 : job.progress
          if (job.status === 'completed' && job.outputBase) {
            await rememberOutputDir(job.outputBase).catch(() => undefined)
          }
        } catch (err) {
          if (err instanceof NovelJobCancelled || this.cancelFlags.has(job.id)) {
            job.status = 'cancelled'
          } else {
            job.status = 'failed'
            job.error = (err as Error).message
            logger.error(`小说任务失败 ${job.id}: ${(err as Error).message}`)
          }
        } finally {
          this.cancelFlags.delete(job.id)
        }

        if (this.jobs.get(job.id) === job) {
          job.current = undefined
          job.updatedAt = nowIso()
          await this.save(job)
        }
      }
    } finally {
      this.running = false
    }
  }
}

export const novelJobManager = new NovelJobManager()
