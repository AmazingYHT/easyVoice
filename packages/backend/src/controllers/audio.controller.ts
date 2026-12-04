import { Request, Response } from 'express'
import fs from 'fs/promises'
import path from 'path'
import { AUDIO_DIR } from '../config'
import taskManager from '../utils/taskManager'

/** Kept out of the cleanup: regenerable Edge segment cache and legacy per-book novel audio. */
const KEEP = new Set(['.cache', 'novel'])

export interface AudioStorageInfo {
  files: number
  bytes: number
}

function ok(res: Response, data: unknown): void {
  res.json({ success: true, code: 200, data })
}

function fail(res: Response, err: unknown, status = 400): void {
  const message = err instanceof Error ? err.message : String(err)
  res.status(status).json({ success: false, code: status, message })
}

async function measureDir(target: string): Promise<AudioStorageInfo> {
  const entries = await fs.readdir(target, { withFileTypes: true }).catch(() => [])
  let files = 0
  let bytes = 0
  for (const entry of entries) {
    const full = path.join(target, entry.name)
    if (entry.isDirectory()) {
      const inner = await measureDir(full)
      files += inner.files
      bytes += inner.bytes
    } else if (entry.isFile()) {
      files += 1
      bytes += (await fs.lstat(full).catch(() => undefined))?.size ?? 0
    }
  }
  return { files, bytes }
}

interface CleanableEntry {
  path: string
  info: AudioStorageInfo
}

/** Top-level generated audio in AUDIO_DIR: mp3/srt files and per-task split folders. */
async function scanCleanable(): Promise<{ entries: CleanableEntry[]; total: AudioStorageInfo }> {
  const dirents = await fs.readdir(AUDIO_DIR, { withFileTypes: true }).catch(() => [])
  const entries: CleanableEntry[] = []
  const total: AudioStorageInfo = { files: 0, bytes: 0 }
  for (const dirent of dirents) {
    if (KEEP.has(dirent.name) || dirent.name.startsWith('.')) continue
    const full = path.join(AUDIO_DIR, dirent.name)
    const info = dirent.isDirectory()
      ? await measureDir(full)
      : { files: 1, bytes: (await fs.lstat(full).catch(() => undefined))?.size ?? 0 }
    entries.push({ path: full, info })
    total.files += info.files
    total.bytes += info.bytes
  }
  return { entries, total }
}

export async function getAudioStorageHandler(_req: Request, res: Response): Promise<void> {
  try {
    ok(res, (await scanCleanable()).total)
  } catch (err) {
    fail(res, err)
  }
}

export async function clearAudioStorageHandler(_req: Request, res: Response): Promise<void> {
  try {
    if (taskManager.getPendingTasks().length) throw new Error('有生成任务进行中，请完成后再清理')
    const { entries } = await scanCleanable()
    const removed: AudioStorageInfo = { files: 0, bytes: 0 }
    for (const entry of entries) {
      removed.files += entry.info.files
      removed.bytes += entry.info.bytes
      await fs.rm(entry.path, { recursive: true, force: true })
    }
    ok(res, removed)
  } catch (err) {
    fail(res, err)
  }
}
