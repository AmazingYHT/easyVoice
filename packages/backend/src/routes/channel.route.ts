import { Router } from 'express'
import {
  createChannelHandler,
  deleteChannelHandler,
  listChannelsHandler,
  synthesizeChannelHandler,
  testChannelHandler,
  updateChannelHandler,
} from '../controllers/channel.controller'

const router = Router()

router.get('/', listChannelsHandler)
router.post('/', createChannelHandler)
router.post('/test', testChannelHandler)
router.put('/:key', updateChannelHandler)
router.delete('/:key', deleteChannelHandler)
router.post('/:key/synthesize', synthesizeChannelHandler)

export default router
