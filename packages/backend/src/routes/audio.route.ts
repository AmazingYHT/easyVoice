import { Router } from 'express'
import { clearAudioStorageHandler, getAudioStorageHandler } from '../controllers/audio.controller'

const router = Router()

router.get('/storage', getAudioStorageHandler)
router.delete('/storage', clearAudioStorageHandler)

export default router
