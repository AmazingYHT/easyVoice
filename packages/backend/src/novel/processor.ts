import fs from 'fs/promises'
import type { FileHandle } from 'fs/promises'
import os from 'os'
import path from 'path'
import { execFile } from 'child_process'
import { promisify } from 'util'
import {
  APP_ROOT,
  NOVEL_OUTPUT_DIR,
  SEGMENT_MAX_RETRIES,
  SEGMENT_RETRY_BASE_DELAY_MS,
  STATIC_DOMAIN,
} from '../config'
import { logger } from '../utils/logger'
import { getLangConfig, safeRunWithRetry } from '../utils'
import { mapLimited } from '../utils/concurrency'
import { planSpeech } from '../services/textNormalize'
import { defaultVoiceFor, fetchLLMSegment, formatLlmSegments, unitsToCast } from '../services/tts.shared'
import type { CastSegment } from '../services/tts.shared'
import { getPrompt } from '../llm/prompt/generateSegment'
import { generateSingleVoiceBuffer } from '../services/edge-tts.service'
import { silentMp3 } from '../utils/mp3'
import { getChannel } from './channels'
import { getEasyVoiceLlm } from '../channels/easyvoice'
import { readChapter } from './storage'
import { synthesizeChannel } from '../channels/synthesize'
import { splitText } from '../channels/text'
import type { NovelChannelConfig, NovelJob, NovelOutput } from './types'

type ChapterContent = Awaited<ReturnType<typeof readChapter>>

export class NovelJobCancelled extends Error {
  constructor() {
    super('任务已取消')
    this.name = 'NovelJobCancelled'
  }
}

export interface NovelJobHooks {
  isCancelled(): boolean
  update(patch: Partial<NovelJob>): Promise<void>
}

const retryOptions = {
  retries: SEGMENT_MAX_RETRIES,
  baseDelayMs: SEGMENT_RETRY_BASE_DELAY_MS,
  onError: (err: unknown, attempt: number) =>
    logger.warn(`Novel segment failed (attempt ${attempt}/${SEGMENT_MAX_RETRIES}): ${(err as Error).message}`),
}

const PROVIDER_PARALLEL_CHUNKS = 3

/** Folder-safe book title for the output path. */
export function safeDirName(title: string): string {
  const cleaned = title
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_')
    .replace(/[. ]+$/g, '')
    .trim()
  return (cleaned || '未命名').slice(0, 60)
}

/** File-name-safe text (keeps the title readable). */
function safeFileBase(name: string): string {
  return name
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_')
    .replace(/[. ]+$/g, '')
    .trim()
    .slice(0, 80)
}

/** Absolute base folder for a job; empty or relative custom bases resolve against the project root. */
export function resolveOutputBase(customBase?: string): string {
  const raw = (customBase || '').trim()
  if (!raw) return NOVEL_OUTPUT_DIR
  return path.isAbsolute(raw) ? path.resolve(raw) : path.join(APP_ROOT, raw)
}

/**
 * Default layout: <base>/<book title>/<generation time>_<job suffix>/.
 * Files are named after the chapter ("第0001章 朝气蓬勃.mp3"), or as a range
 * ("0001-0005章.mp3") when several chapters share one MP3.
 * A custom base may be absolute or relative to the project root.
 */
export function resolveJobOutputDir(
  bookTitle: string,
  createdAt: string,
  customBase?: string,
  jobId?: string
): string {
  const base = resolveOutputBase(customBase)
  const date = new Date(createdAt)
  const pad = (value: number) => String(value).padStart(2, '0')
  const stamp = `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(
    date.getHours()
  )}${pad(date.getMinutes())}${pad(date.getSeconds())}`
  const suffix = jobId ? `_${jobId.slice(-4)}` : ''
  return path.join(base, safeDirName(bookTitle), `${stamp}${suffix}`)
}

function prosodyOf(job: NovelJob) {
  return {
    voice: job.voice,
    rate: job.rate || '+0%',
    pitch: job.pitch || '+0Hz',
    volume: job.volume || '+0%',
  }
}

interface Writer {
  write(buffer: Buffer): Promise<void>
}

function createWriter(handle: FileHandle): Writer {
  let offset = 0
  return {
    async write(buffer: Buffer) {
      await handle.write(buffer, 0, buffer.length, offset)
      offset += buffer.length
    },
  }
}

const execFileAsync = promisify(execFile)

/**
 * Raw byte concat keeps every TTS segment's own Xing header, so players can
 * only estimate the duration and keep growing it while buffering. Remux once
 * (stream copy, no re-encode) to write a single correct Xing header; on
 * failure the raw file is kept and playback still works.
 */
async function finalizeMp3(filePath: string): Promise<void> {
  const tmp = `${filePath}.remux.mp3`
  try {
    await execFileAsync('ffmpeg', [
      '-y', '-v', 'error', '-i', filePath, '-c', 'copy', '-write_xing', '1', tmp,
    ])
    await fs.rename(tmp, filePath)
  } catch (err) {
    await fs.rm(tmp, { force: true }).catch(() => undefined)
    logger.warn(`MP3 重封装失败，保留原始文件 ${path.basename(filePath)}: ${(err as Error).message}`)
  }
}

type ChapterProgress = (fraction: number) => Promise<void>

async function appendEasyVoiceChapter(
  writer: Writer,
  content: string,
  job: NovelJob,
  tmpOutput: string,
  hooks: NovelJobHooks,
  onProgress: ChapterProgress
): Promise<void> {
  const units = unitsToCast(planSpeech(content), prosodyOf(job))
  const total = Math.max(1, units.length)
  for (let i = 0; i < units.length; i += 1) {
    const unit = units[i]
    if (hooks.isCancelled()) throw new NovelJobCancelled()
    if (unit.silenceMs) {
      await writer.write(silentMp3(unit.silenceMs).buffer)
    } else {
      const buffer = await safeRunWithRetry(
        () =>
          generateSingleVoiceBuffer({
            text: unit.text,
            voice: unit.voice,
            rate: unit.rate,
            pitch: unit.pitch,
            volume: unit.volume,
            output: tmpOutput,
          }),
        retryOptions
      )
      await writer.write(buffer)
    }
    await onProgress((i + 1) / total)
  }
}

/**
 * AI casting (saved AI default): the LLM assigns a voice per role for each speech
 * unit, then Edge synthesizes the pieces. Casting failures fall back to the job voice.
 */
async function appendAiChapter(
  writer: Writer,
  content: string,
  job: NovelJob,
  tmpOutput: string,
  llm: { baseURL?: string; apiKey?: string; model?: string },
  hooks: NovelJobHooks,
  onProgress: ChapterProgress
): Promise<void> {
  const units = planSpeech(content)
  const total = Math.max(1, units.length)
  const prosody = prosodyOf(job)
  const { lang, voiceList } = await getLangConfig(content)
  const fallbackVoice =
    prosody.voice && prosody.voice.includes('-') ? prosody.voice : defaultVoiceFor(lang, content)

  for (let i = 0; i < units.length; i += 1) {
    const unit = units[i]
    if (hooks.isCancelled()) throw new NovelJobCancelled()
    if (unit.type === 'break') {
      await writer.write(silentMp3(unit.ms).buffer)
    } else {
      let cast: CastSegment[]
      try {
        const resp = await fetchLLMSegment(getPrompt(lang, voiceList, unit.text), llm)
        cast = formatLlmSegments(resp?.segments || [], { voiceList, fallbackVoice })
        if (!cast.length) throw new Error('empty casting')
      } catch (err) {
        logger.warn(`Novel AI casting failed, fallback voice: ${(err as Error).message}`)
        cast = [{ text: unit.text, ...prosody }]
      }
      for (const seg of cast) {
        if (hooks.isCancelled()) throw new NovelJobCancelled()
        if (seg.silenceMs) {
          await writer.write(silentMp3(seg.silenceMs).buffer)
          continue
        }
        const buffer = await safeRunWithRetry(
          () =>
            generateSingleVoiceBuffer({
              text: seg.text,
              voice: seg.voice,
              rate: seg.rate || prosody.rate,
              pitch: seg.pitch || prosody.pitch,
              volume: seg.volume || prosody.volume,
              output: tmpOutput,
            }),
          retryOptions
        )
        await writer.write(buffer)
      }
    }
    await onProgress((i + 1) / total)
  }
}

/** Custom providers (MiMo / OpenAI-compatible): plain per-chunk synthesis, no prosody/multi-voice. */
async function appendProviderChapter(
  writer: Writer,
  content: string,
  channel: NovelChannelConfig,
  job: NovelJob,
  hooks: NovelJobHooks,
  onProgress: ChapterProgress
): Promise<void> {
  const chunks = splitText(content, channel.maxChars)
  const totalChars = chunks.reduce((sum, chunk) => sum + chunk.length, 0) || 1
  let writtenChars = 0
  // Clone/cloud providers answer in seconds per chunk; a few in flight hide latency.
  const buffers = await mapLimited(chunks, PROVIDER_PARALLEL_CHUNKS, async (chunk) => {
    if (hooks.isCancelled()) throw new NovelJobCancelled()
    const { buffer } = await safeRunWithRetry(
      () =>
        synthesizeChannel(channel.synthesisKey || job.channel, {
          text: chunk,
          voice: job.voice,
          instruction: channel.instruction,
        }),
      retryOptions
    )
    writtenChars += chunk.length
    await onProgress(writtenChars / totalChars)
    return buffer
  })
  for (const buffer of buffers) await writer.write(buffer)
}

export async function runNovelJob(job: NovelJob, hooks: NovelJobHooks): Promise<NovelOutput[]> {
  const channel = getChannel(job.channel)
  if (!channel) throw new Error('未知的语音渠道')
  const aiLlm = channel.ai ? getEasyVoiceLlm() : undefined

  const indices = [...job.chapterIndices].sort((a, b) => a - b)
  if (!indices.length) throw new Error('未选择章节')

  const outputDir = job.outputDir || resolveJobOutputDir(job.bookTitle, job.createdAt, undefined, job.id)
  await fs.rm(outputDir, { recursive: true, force: true })
  await fs.mkdir(outputDir, { recursive: true })
  if (job.outputDir !== outputDir) await hooks.update({ outputDir })

  // Edge writes a subtitle json next to `output`; keep it out of the output folders.
  const tmpDir = path.join(os.tmpdir(), 'easyvoice-novel')
  await fs.mkdir(tmpDir, { recursive: true })
  const tmpOutput = path.join(tmpDir, `${job.id}.mp3`)

  const outputs: NovelOutput[] = []
  const width = Math.max(4, String(indices[indices.length - 1] + 1).length)
  const padChapter = (no: number) => String(no).padStart(width, '0')
  const usedNames = new Set<string>()
  let done = 0
  let lastProgress = 0
  // Smooth progress inside a chapter: (finished chapters + fraction) / total chapters.
  const reportProgress = async (chaptersDone: number, fraction: number) => {
    const clamped = Math.max(0, Math.min(1, fraction))
    const percent = Math.min(99, Math.floor(((chaptersDone + clamped) / indices.length) * 100))
    if (percent <= lastProgress) return
    lastProgress = percent
    await hooks.update({ progress: percent })
  }

  try {
    for (let i = 0; i < indices.length; i += job.chaptersPerFile) {
      const group = indices.slice(i, i + job.chaptersPerFile)
      const from = group[0] + 1
      const to = group[group.length - 1] + 1

      let preloaded: ChapterContent | null = null
      let base: string
      if (group.length === 1) {
        preloaded = await readChapter(job.bookId, group[0])
        base = safeFileBase(preloaded.title) || `第${padChapter(from)}章`
      } else {
        base = `${padChapter(from)}-${padChapter(to)}章`
      }
      let name = `${base}.mp3`
      for (let n = 2; usedNames.has(name); n += 1) name = `${base} (${n}).mp3`
      usedNames.add(name)
      const outPath = path.join(outputDir, name)

      const handle = await fs.open(outPath, 'w')
      const writer = createWriter(handle)
      try {
        for (const index of group) {
          if (hooks.isCancelled()) throw new NovelJobCancelled()
          const chapter = preloaded ?? (await readChapter(job.bookId, index))
          preloaded = null
          await hooks.update({ current: chapter.title })
          if (channel.ai && aiLlm) {
            await appendAiChapter(writer, chapter.content, job, tmpOutput, aiLlm, hooks, (fraction) =>
              reportProgress(done, fraction)
            )
          } else if (channel.provider && channel.provider !== 'edge') {
            await appendProviderChapter(writer, chapter.content, channel, job, hooks, (fraction) =>
              reportProgress(done, fraction)
            )
          } else {
            await appendEasyVoiceChapter(writer, chapter.content, job, tmpOutput, hooks, (fraction) =>
              reportProgress(done, fraction)
            )
          }
          done += 1
          lastProgress = Math.round((done / indices.length) * 100)
          await hooks.update({
            doneChapters: done,
            progress: lastProgress,
            outputs: [...outputs],
          })
        }
      } catch (err) {
        await handle.close().catch(() => undefined)
        await fs.rm(outPath, { force: true }).catch(() => undefined)
        throw err
      }
      await handle.close()
      await finalizeMp3(outPath)

      const stat = await fs.stat(outPath)
      const output: NovelOutput = {
        name,
        url: `${STATIC_DOMAIN}/api/v1/novel/jobs/${job.id}/stream/${outputs.length}`,
        size: stat.size,
        path: outPath,
        fromIndex: group[0],
        toIndex: group[group.length - 1],
        chapters: group,
      }
      outputs.push(output)
      await hooks.update({ outputs: [...outputs] })
    }
  } finally {
    await fs.rm(tmpOutput, { force: true }).catch(() => undefined)
    await fs.rm(`${tmpOutput}.json`, { force: true }).catch(() => undefined)
  }

  return outputs
}
