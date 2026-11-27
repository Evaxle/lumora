import { put } from './store'
import { filename, type Prefs } from './core'
export class LiveDerivative {
  worker: Worker
  ready = false
  capturing = false
  occupied = false
  stopped = false
  dropped = 0
  frames = 0
  generated = 0
  cost = 0
  error = ''
  paused = false
  offset = 0
  pauseTime = -1
  queue: { image: ImageBitmap; time: number }[] = []
  done?: (v: any) => void
  constructor(
    readonly p: Prefs,
    w: number,
    h: number,
  ) {
    this.worker = new Worker(new URL('./live.worker.ts', import.meta.url))
    this.worker.onmessage = ({ data: m }) => {
      if (m.error) {
        this.error = m.error
        this.ready = false
        this.done?.(undefined)
        return
      }
      if (m.done) {
        this.done?.(m)
        return
      }
      this.ready = true
      this.occupied = false
      if (m.frames) {
        this.frames = m.frames
        this.generated = m.generated
        this.cost = m.cost
      }
      this.pump()
    }
    this.worker.onerror = (e) => {
      this.error = e.message
      this.ready = false
      this.done?.(undefined)
    }
    const factor = Math.min(p.upscale, 960 / Math.max(w, h))
    this.worker.postMessage({
      kind: 'start',
      width: Math.max(2, Math.round((w * factor) / 2) * 2),
      height: Math.max(2, Math.round((h * factor) / 2) * 2),
      fps: p.interpolate,
      bitrate: p.exportBitrate,
      budget: p.renderBudget * 1048576 * 0.35,
    })
  }
  pump() {
    if (!this.ready || this.occupied || !this.queue.length) return
    const f = this.queue.shift()!
    this.occupied = true
    this.worker.postMessage(
      { kind: 'frame', ...f, bitrate: this.p.exportBitrate },
      [f.image],
    )
  }
  frame(c: HTMLCanvasElement, time: number, paused: boolean) {
    if (paused) {
      if (this.pauseTime < 0) this.pauseTime = time
      return
    }
    if (this.pauseTime >= 0) {
      this.offset += time - this.pauseTime
      this.pauseTime = -1
    }
    if (!this.ready || this.stopped || this.error) return
    const depth =
      this.p.processing === 'Buffered'
        ? Math.max(
            1,
            Math.min(
              8,
              Math.floor((this.p.bufferMs / 1000) * this.p.fps),
              Math.floor(
                (this.p.renderBudget * 1048576 * 0.15) /
                  (c.width * c.height * 4),
              ),
            ),
          )
        : 1
    if (this.capturing || this.queue.length >= depth) {
      this.dropped++
      return
    }
    this.capturing = true
    createImageBitmap(c)
      .then((image) => {
        if (this.stopped || this.error) {
          image.close()
          return
        }
        this.queue.push({ image, time: time - this.offset })
        this.pump()
      })
      .catch((e) => (this.error = e.message))
      .finally(() => (this.capturing = false))
  }
  async finish(sourceId: IDBValidKey, sourceFPS?: number) {
    this.stopped = true
    try {
      if (this.error || !this.ready) return
      const result = await new Promise<any>((ok) => {
        const timeout = setTimeout(() => ok(undefined), 10000)
        this.done = (v) => {
          clearTimeout(timeout)
          ok(v)
        }
        this.queue.forEach((f) => f.image.close())
        this.queue = []
        this.worker.postMessage({ kind: 'end' })
      })
      if (!result?.buffer) return
      const blob = new Blob([result.buffer], { type: result.mime })
      await put({
        blob,
        name: filename(blob, 'Lumora-motion'),
        date: Date.now(),
        meta: {
          derivedFrom: sourceId,
          sourceFPS,
          requestedSourceFPS: this.p.fps,
          requestedMotionFPS: this.p.interpolate,
          processedFPS: result.frames / result.seconds,
          generatedFrames: result.generated,
          cutHolds: result.holds,
          droppedProcessingInputs: this.dropped,
          audio: 'Silent live preview derivative. Audio is in the original.',
        },
      })
    } finally {
      this.destroy()
    }
  }
  destroy() {
    this.stopped = true
    this.queue.forEach((f) => f.image.close())
    this.queue = []
    this.worker.terminate()
  }
}
