import { performance } from 'node:perf_hooks'
import type { BrowserWindow } from 'electron'

const CHECKPOINT_INTERVAL_MS = 15_000
const FLUSH_INTERVAL_MS = 60_000

type UsageReason = 'coldStart' | 'foreground' | 'trackingEnabled'
type UsageClient = {
  beginUsageSession(reason: UsageReason): void
  checkpointUsageSession(): void
  endUsageSession(): void
  clearPendingUsageReports(): void
  flushUsageReports(): Promise<number>
}

/** Connect the SDK's single durable usage span to the main window and app lifecycle. */
export class DesktopUsage {
  private window: BrowserWindow | null = null
  private enabled: boolean
  private suspended = false
  private quitting = false
  private inSession = false
  private nextReason: UsageReason = 'coldStart'
  private timer: ReturnType<typeof setInterval> | undefined
  private lastFlushAt = -Infinity
  private flushing = false

  constructor(
    private readonly sdk: () => UsageClient,
    private readonly onError: (error: unknown) => void,
    enabled: boolean,
  ) {
    this.enabled = enabled
    if (enabled) this.startTimer()
    else this.clear()
  }

  attach(window: BrowserWindow): void {
    if (this.quitting || this.window === window) return
    this.detach()
    this.window = window
    window.on('focus', this.reconcile)
    window.on('show', this.reconcile)
    window.on('restore', this.reconcile)
    window.on('blur', this.leaveForeground)
    window.on('hide', this.leaveForeground)
    window.on('minimize', this.leaveForeground)
    window.once('closed', this.windowClosed)
    this.reconcile()
  }

  setEnabled(enabled: boolean): void {
    if (this.quitting || this.enabled === enabled) return
    this.enabled = enabled
    if (enabled) {
      this.nextReason = 'trackingEnabled'
      this.startTimer()
      this.reconcile()
    } else {
      this.stopTimer()
      this.end()
      this.clear()
    }
  }

  suspend(): void {
    this.suspended = true
    this.end()
  }

  resume(): void {
    this.suspended = false
    this.reconcile()
  }

  quit(): void {
    this.quitting = true
    this.stopTimer()
    // The SDK persists the end synchronously. A flush already in progress, or started
    // here when due, never holds Electron's quit path open.
    this.detach()
    this.flushIfDue()
  }

  private readonly reconcile = (): void => {
    const window = this.window
    const foreground = this.enabled && !this.suspended && !this.quitting && window &&
      !window.isDestroyed() && window.isVisible() && !window.isMinimized() && window.isFocused()
    if (foreground && !this.inSession) {
      this.inSession = this.run((client) => client.beginUsageSession(this.nextReason))
      if (this.inSession) this.nextReason = 'foreground'
    } else if (!foreground) {
      this.end()
    }
    if (foreground) this.flushIfDue()
  }

  private readonly leaveForeground = (): void => {
    // A negative window event ends the span even if a native state getter is stale.
    if (this.end()) this.flushIfDue()
  }

  private readonly windowClosed = (): void => {
    if (this.detach()) this.flushIfDue()
  }

  private detach(): boolean {
    const window = this.window
    this.window = null
    if (window) {
      window.removeListener('focus', this.reconcile)
      window.removeListener('show', this.reconcile)
      window.removeListener('restore', this.reconcile)
      window.removeListener('blur', this.leaveForeground)
      window.removeListener('hide', this.leaveForeground)
      window.removeListener('minimize', this.leaveForeground)
      window.removeListener('closed', this.windowClosed)
    }
    return this.end()
  }

  private end(): boolean {
    if (!this.inSession) return false
    this.inSession = false
    this.run((client) => client.endUsageSession())
    return true
  }

  private clear(): void {
    this.run((client) => client.clearPendingUsageReports())
  }

  private run(action: (client: UsageClient) => void): boolean {
    try {
      action(this.sdk())
      return true
    } catch (error) {
      this.onError(error)
      return false
    }
  }

  private startTimer(): void {
    this.timer = setInterval(() => {
      if (this.suspended || !this.enabled || this.quitting) return
      if (this.inSession) this.run((client) => client.checkpointUsageSession())
      this.flushIfDue()
    }, CHECKPOINT_INTERVAL_MS)
    this.timer.unref()
  }

  private stopTimer(): void {
    clearInterval(this.timer)
    this.timer = undefined
  }

  private flushIfDue(): void {
    if (!this.enabled || this.suspended || this.flushing) return
    const now = performance.now()
    if (now - this.lastFlushAt < FLUSH_INTERVAL_MS) return
    this.lastFlushAt = now
    this.flushing = true
    void this.flush()
  }

  private async flush(): Promise<void> {
    try {
      await this.sdk().flushUsageReports()
    } catch (error) {
      this.onError(error)
    } finally {
      this.flushing = false
    }
  }
}
