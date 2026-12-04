import { MAX_SCAN_FILES, ScanCancelled, scanLibrary } from './library'
import type { ScanProgress, ScanTaskState } from './types'

/**
 * Runs library scans in the background so a large first scan (tens of thousands
 * of books) does not block the HTTP request. State lives in memory: a restart
 * aborts the run before the book index is written, and the next scan starts over.
 */

function nowIso(): string {
  return new Date().toISOString()
}

function initialProgress(): ScanProgress {
  return {
    phase: 'walking',
    processed: 0,
    total: 0,
    added: 0,
    updated: 0,
    removed: 0,
    unchanged: 0,
    skipped: 0,
    truncated: false,
    fileLimit: MAX_SCAN_FILES,
  }
}

class ScanManager {
  private state: ScanTaskState = { ...initialProgress(), status: 'idle' }
  private cancelRequested = false
  private running: Promise<void> | null = null

  getState(): ScanTaskState {
    return { ...this.state }
  }

  /** Starts a scan, or returns the running one if a scan is already in progress. */
  start(onlyPath?: string): ScanTaskState {
    if (this.running) return this.getState()
    this.cancelRequested = false
    this.state = { ...initialProgress(), status: 'running', startedAt: nowIso(), skippedItems: [] }
    this.running = this.run(onlyPath)
    return this.getState()
  }

  cancel(): ScanTaskState {
    if (this.running) {
      this.cancelRequested = true
      this.state = { ...this.state, cancelling: true }
    }
    return this.getState()
  }

  private async run(onlyPath?: string): Promise<void> {
    try {
      const result = await scanLibrary({
        onlyPath,
        isCancelled: () => this.cancelRequested,
        onProgress: (progress) => {
          this.state = { ...this.state, ...progress }
        },
      })
      this.state = {
        ...this.state,
        status: 'completed',
        finishedAt: nowIso(),
        cancelling: false,
        current: undefined,
        added: result.added,
        updated: result.updated,
        removed: result.removed,
        unchanged: result.unchanged,
        skipped: result.skipped,
        skippedItems: result.skippedItems,
      }
    } catch (err) {
      const cancelled = err instanceof ScanCancelled
      this.state = {
        ...this.state,
        status: cancelled ? 'cancelled' : 'failed',
        finishedAt: nowIso(),
        cancelling: false,
        current: undefined,
        error: cancelled ? undefined : (err as Error).message,
      }
    } finally {
      this.running = null
    }
  }
}

export const scanManager = new ScanManager()
