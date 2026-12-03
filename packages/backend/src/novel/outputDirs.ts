import fs from 'fs/promises'
import path from 'path'
import { NOVEL_DIR, NOVEL_OUTPUT_DIR } from '../config'

/**
 * Extra output directories the operator added on the page. Jobs may write into
 * any of them; the default (NOVEL_OUTPUT_DIR) always exists and cannot be removed.
 * Docker deployments mount each extra directory, then add its container path here.
 */

const OUTPUT_STATE = path.join(NOVEL_DIR, 'output-dirs.json')

interface OutputState {
  dirs: string[]
}

export interface OutputDirEntry {
  path: string
  exists: boolean
}

export interface OutputInfo {
  outputDir: string
  outputDirs: OutputDirEntry[]
}

let stateLock: Promise<unknown> = Promise.resolve()
function withStateLock<T>(fn: () => Promise<T>): Promise<T> {
  const run = stateLock.then(fn, fn)
  stateLock = run.then(
    () => undefined,
    () => undefined
  )
  return run
}

function samePath(left: string, right: string): boolean {
  const normalize = (value: string) =>
    process.platform === 'win32' ? value.toLowerCase() : value
  return normalize(path.resolve(left)) === normalize(path.resolve(right))
}

async function readState(): Promise<OutputState> {
  try {
    const parsed = JSON.parse(await fs.readFile(OUTPUT_STATE, 'utf8'))
    const dirs = Array.isArray(parsed?.dirs)
      ? parsed.dirs.filter((item: unknown): item is string => typeof item === 'string' && !!item.trim())
      : []
    return { dirs: dirs.map((item: string) => path.resolve(item)) }
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return { dirs: [] }
    throw err
  }
}

async function writeState(state: OutputState): Promise<void> {
  await fs.writeFile(OUTPUT_STATE, JSON.stringify({ dirs: state.dirs }, null, 2), 'utf8')
}

function normalizeInput(raw: unknown): string {
  const input = String(raw ?? '').trim().replace(/^["']|["']$/g, '')
  if (!input) throw new Error('请输入目录路径')
  if (!path.isAbsolute(input)) throw new Error('请填写服务器本机绝对路径')
  return path.resolve(input)
}

async function dirExists(dir: string): Promise<boolean> {
  try {
    return (await fs.stat(dir)).isDirectory()
  } catch {
    return false
  }
}

export async function getOutputInfo(): Promise<OutputInfo> {
  const state = await readState()
  const outputDirs = await Promise.all(
    state.dirs.map(async (dir) => ({ path: dir, exists: await dirExists(dir) }))
  )
  return { outputDir: NOVEL_OUTPUT_DIR, outputDirs }
}

export async function addOutputDir(raw: unknown): Promise<OutputInfo> {
  const dir = normalizeInput(raw)
  if (samePath(dir, NOVEL_OUTPUT_DIR)) throw new Error('该目录已是默认输出目录')
  if (!(await dirExists(dir))) throw new Error('目录不存在或不是文件夹（Docker 部署需先把目录挂载进容器）')
  await withStateLock(async () => {
    const state = await readState()
    if (state.dirs.some((item) => samePath(item, dir))) throw new Error('该目录已添加')
    state.dirs.push(dir)
    await writeState(state)
  })
  return getOutputInfo()
}

/**
 * Adds a directory after a job succeeded without surfacing errors: the default
 * directory and duplicates are ignored, so a typed path silently joins the list.
 */
export async function rememberOutputDir(raw: string): Promise<void> {
  let dir: string
  try {
    dir = normalizeInput(raw)
  } catch {
    return
  }
  if (samePath(dir, NOVEL_OUTPUT_DIR)) return
  if (!(await dirExists(dir))) return
  await withStateLock(async () => {
    const state = await readState()
    if (state.dirs.some((item) => samePath(item, dir))) return
    state.dirs.push(dir)
    await writeState(state)
  })
}

export async function removeOutputDir(raw: unknown): Promise<OutputInfo> {
  const dir = normalizeInput(raw)
  await withStateLock(async () => {
    const state = await readState()
    state.dirs = state.dirs.filter((item) => !samePath(item, dir))
    await writeState(state)
  })
  return getOutputInfo()
}
