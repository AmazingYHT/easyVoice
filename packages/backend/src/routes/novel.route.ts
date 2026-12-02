import { Router } from 'express'
import {
  addLibrarySourceHandler,
  cancelJobHandler,
  clearExcludedHandler,
  clearFinishedJobsHandler,
  createBookHandler,
  createJobHandler,
  deleteBookHandler,
  deleteJobHandler,
  downloadOutputHandler,
  getBookHandler,
  getChapterHandler,
  getJobHandler,
  getLibraryHandler,
  getNovelConfigHandler,
  listBooksHandler,
  listChannels,
  listJobsHandler,
  removeLibrarySourceHandler,
  scanLibraryHandler,
  streamOutputHandler,
} from '../controllers/novel.controller'

const router = Router()

router.get('/config', getNovelConfigHandler)
router.get('/channels', listChannels)

router.get('/library', getLibraryHandler)
router.post('/library/sources', addLibrarySourceHandler)
router.delete('/library/sources', removeLibrarySourceHandler)
router.post('/library/scan', scanLibraryHandler)
router.post('/library/excluded/clear', clearExcludedHandler)

router.get('/books', listBooksHandler)
router.post('/books', createBookHandler)
router.get('/books/:id', getBookHandler)
router.delete('/books/:id', deleteBookHandler)
router.get('/books/:id/chapters/:index', getChapterHandler)
router.post('/books/:id/jobs', createJobHandler)

router.get('/jobs', listJobsHandler)
router.post('/jobs/clear', clearFinishedJobsHandler)
router.get('/jobs/:id', getJobHandler)
router.delete('/jobs/:id', deleteJobHandler)
router.post('/jobs/:id/cancel', cancelJobHandler)
router.get('/jobs/:id/download/:index', downloadOutputHandler)
router.get('/jobs/:id/stream/:index', streamOutputHandler)

export default router
