import { Application } from 'express'
import ttsRoutes from './tts.route'
import channelRoutes from './channel.route'
import novelRoutes from './novel.route'
import audioRoutes from './audio.route'
import history from 'connect-history-api-fallback'
import { healthHandler } from '../middleware/health.middleware'

export function setupRoutes(app: Application): void {
  app.use('/api/v1/tts', ttsRoutes)
  app.use('/api/v1/channels', channelRoutes)
  app.use('/api/v1/novel', novelRoutes)
  app.use('/api/v1/audio', audioRoutes)
  app.use('/api/health', healthHandler)
  app.use(history())
}
