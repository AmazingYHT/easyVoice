import { Router } from 'express'
import {
  addLibrarySourceHandler,
  addOutputDirHandler,
  cancelJobHandler,
  clearBooksHandler,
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
  listExcludedHandler,
  listJobsHandler,
  removeLibrarySourceHandler,
  removeOutputDirHandler,
  restoreExcludedHandler,
  scanLibraryHandler,
  streamOutputHandler,
} from '../controllers/novel.controller'

const router = Router()

router.get('/config', getNovelConfigHandler)
router.post('/output-dirs', addOutputDirHandler)
router.delete('/output-dirs', removeOutputDirHandler)
router.get('/channels', listChannels)

router.get('/library', getLibraryHandler)
router.post('/library/sources', addLibrarySourceHandler)
router.delete('/library/sources', removeLibrarySourceHandler)
router.post('/library/scan', scanLibraryHandler)
router.get('/library/excluded', listExcludedHandler)
router.post('/library/excluded/restore', restoreExcludedHandler)

router.get('/books', listBooksHandler)
router.post('/books', createBookHandler)
router.post('/books/clear', clearBooksHandler)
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
