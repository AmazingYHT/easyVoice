import { Router } from 'express'
import {
  mimoGenerate,
  mimoClone,
  mimoDesign,
  mimoCloneStream,
  mimoDesignStream,
  mimoStatus,
  mimoVoices,
  mimoModels,
} from '../controllers/mimo.controller'

const router = Router()

router.get('/status', mimoStatus)
router.get('/voices', mimoVoices)
router.get('/models', mimoModels)

router.post('/generate', mimoGenerate)
router.post('/clone', mimoClone)
router.post('/design', mimoDesign)
router.post('/cloneStream', mimoCloneStream)
router.post('/designStream', mimoDesignStream)

export default router
