import { createApp } from './app'
import { AUDIO_DIR, PUBLIC_DIR, RATE_LIMIT, RATE_LIMIT_WINDOW, PORT } from './config'
import { ttsPluginManager } from './tts/pluginManager'
import { novelJobManager } from './novel/jobManager'
import { logger } from './utils/logger'

// Prevent a single bad request (e.g. invalid header chars) from taking down the process.
process.on('uncaughtException', (err) => {
  logger.error('uncaughtException:', err)
})
process.on('unhandledRejection', (reason) => {
  logger.error('unhandledRejection:', reason)
})

const app = createApp({
  isDev: process.env.NODE_ENV === 'development',
  rateLimit: RATE_LIMIT,
  rateLimitWindow: RATE_LIMIT_WINDOW,
  audioDir: AUDIO_DIR,
  publicDir: PUBLIC_DIR,
})

const server = app.listen(PORT, async () => {
  await ttsPluginManager.initializeEngines()
  await novelJobManager.init()
  console.log(`Server running on port ${PORT}`)
})

// In Docker the process is PID 1: unhandled SIGTERM is dropped by the kernel,
// so `docker stop` always waits the full grace period and then SIGKILLs.
let shuttingDown = false
function shutdown(signal: NodeJS.Signals): void {
  if (shuttingDown) return
  shuttingDown = true
  logger.info(`Received ${signal}, shutting down`)
  server.close(() => {
    logger.info('HTTP server closed')
    process.exit(0)
  })
  // Keep-alive connections or in-flight jobs may hold close() open; don't block restarts.
  setTimeout(() => {
    logger.warn('Shutdown timed out, forcing exit')
    process.exit(0)
  }, 5000).unref()
}

process.on('SIGTERM', () => shutdown('SIGTERM'))
process.on('SIGINT', () => shutdown('SIGINT'))
