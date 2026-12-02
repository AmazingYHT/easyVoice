import dotenv from 'dotenv'
import fs from 'fs'
import { resolve, join, dirname, isAbsolute } from 'path'

dotenv.config({
  path: [
    resolve(__dirname, '..', '..', '.env'),
    resolve(__dirname, '..', '..', '..', '..', '.env'),
  ],
})
export const config = {
  port: parseInt(process.env.PORT || '3000', 10),
}

export const AUDIO_DIR = join(__dirname, '..', '..', 'audio')
export const AUDIO_CACHE_DIR = join(AUDIO_DIR, '.cache')
export const PUBLIC_DIR = join(__dirname, '..', '..', 'public')
export const NOVEL_DIR = join(__dirname, '..', '..', 'novel-data')
/** Always-scanned local book directory; put .txt novels here or mount it in Docker. */
export const NOVEL_LIBRARY_DIR = process.env.NOVEL_LIBRARY_DIR || join(NOVEL_DIR, 'library')

/** Repo/app root: nearest ancestor with pnpm-workspace.yaml, else the working directory. */
function findProjectRoot(start: string): string {
  let dir = start
  for (let i = 0; i < 12; i++) {
    if (fs.existsSync(join(dir, 'pnpm-workspace.yaml'))) return dir
    const parent = dirname(dir)
    if (parent === dir) break
    dir = parent
  }
  return start
}
export const APP_ROOT = findProjectRoot(process.cwd())

/** Where generated novel MP3s go by default: <project>/novel-output/<book>/<time>/ */
export const NOVEL_OUTPUT_DIR = (() => {
  const configured = (process.env.NOVEL_OUTPUT_DIR || '').trim()
  if (!configured) return join(APP_ROOT, 'novel-output')
  return isAbsolute(configured) ? configured : join(APP_ROOT, configured)
})()
export const ALLOWED_EXTENSIONS = new Set(['.mp3', '.wav', '.ogg', '.flac', '.srt'])

export const OPENAI_BASE_URL = process.env.OPENAI_BASE_URL
export const OPENAI_API_KEY = process.env.OPENAI_API_KEY
export const MODEL_NAME = process.env.MODEL_NAME

export const STATIC_DOMAIN = process.env.NODE_ENV === 'development' ? 'http://localhost:3000' : ''

export const RATE_LIMIT_WINDOW = parseInt(process.env.RATE_LIMIT_WINDOW || '0') || 10
export const RATE_LIMIT = parseInt(process.env.RATE_LIMIT || '0') || 1e6

export const EDGE_API_LIMIT = parseInt(process.env.EDGE_API_LIMIT || '3') || 3

export const PORT = parseInt(process.env.PORT || '3000') || 3000

export const REGISTER_OPENAI_TTS = process.env.REGISTER_OPENAI_TTS || false

export const REGISTER_KOKORO = process.env.REGISTER_KOKORO || false
export const TTS_KOKORO_URL = process.env.TTS_KOKORO_URL || 'http://localhost:8880/v1'

// Registered by default; engines only call out when a key is supplied (page or MIMO_API_KEY).
export const REGISTER_MIMO_TTS = process.env.REGISTER_MIMO_TTS !== 'false'
export const MIMO_API_KEY = process.env.MIMO_API_KEY
export const MIMO_BASE_URL = process.env.MIMO_BASE_URL || 'https://api.xiaomimimo.com/v1'
export const MIMO_TTS_MODEL = process.env.MIMO_TTS_MODEL || 'mimo-v2.5-tts'
export const MIMO_CLONE_MODEL = process.env.MIMO_CLONE_MODEL || 'mimo-v2.5-tts-voiceclone'
export const MIMO_DESIGN_MODEL = process.env.MIMO_DESIGN_MODEL || 'mimo-v2.5-tts-voicedesign'
export const MIMO_CLONE_MAX_DURATION_S = parseInt(process.env.MIMO_CLONE_MAX_DURATION_S || '10')
export const MIMO_CLONE_MAX_FILE_SIZE_MB = parseInt(process.env.MIMO_CLONE_MAX_FILE_SIZE_MB || '50')
export const UPLOAD_DIR = join(__dirname, '..', '..', 'uploads')

export const LIMIT_TEXT_LENGTH = parseInt(process.env.LIMIT_TEXT_LENGTH || '0')
export const LIMIT_TEXT_LENGTH_ERROR_MESSAGE = process.env.LIMIT_TEXT_LENGTH_ERROR_MESSAGE
export const USE_HELMET = process.env.USE_HELMET === 'true' || false
export const USE_LIMIT = process.env.USE_LIMIT === 'true' || false
export const DIRECT_GEN_LIMIT = process.env.DIRECT_GEN_LIMIT || 200

export const SEGMENT_MAX_RETRIES = parseInt(process.env.SEGMENT_MAX_RETRIES || '3', 10) || 3
export const SEGMENT_RETRY_BASE_DELAY_MS = parseInt(process.env.SEGMENT_RETRY_BASE_DELAY_MS || '1000', 10) || 1000
