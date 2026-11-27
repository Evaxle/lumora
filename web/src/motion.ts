import { clamp, surface } from './core'
import type { SubjectRegion } from './motion-estimate'
export type { SubjectRegion } from './motion-estimate'
export { cameraMotion } from './motion-estimate'
export class Stabilizer {
  readonly canvas = surface(80, 48)
  readonly ctx = this.canvas.getContext('2d', { willReadFrequently: true })!
  worker?: Worker
  pending = false
  generation = 0
  x = 0
  y = 0
  at = 0
  goalX = 0
  goalY = 0

  reset() {
    this.generation++
    this.worker?.terminate()
    this.worker = undefined
    this.pending = false
    this.x = this.y = this.at = this.goalX = this.goalY = 0
  }

  sample(
    video: HTMLVideoElement,
    now: number,
    strength: number,
    pressure: number,
    subject?: SubjectRegion,
  ) {
    this.x += (this.goalX - this.x) * 0.34
    this.y += (this.goalY - this.y) * 0.34
    if (this.pending || now - this.at < (pressure > 0.7 ? 95 : 45)) return
    if (!this.worker) {
      this.worker = new Worker(new URL('./motion.worker.ts', import.meta.url), {
        type: 'module',
      })
      this.worker.onmessage = ({ data }) => {
        if (data.generation !== this.generation) return
        this.pending = false
        this.goalX = clamp(
          this.goalX * 0.72 + (data.x || 0) * data.strength,
          -0.075,
          0.075,
        )
        this.goalY = clamp(
          this.goalY * 0.72 + (data.y || 0) * data.strength,
          -0.075,
          0.075,
        )
      }
      this.worker.onerror = () => {
        this.reset()
        this.at = performance.now() + 4000
      }
    }
    const reset = this.at > 0 && now - this.at > 350
    this.at = now
    const { width, height } = this.canvas
    this.ctx.drawImage(video, 0, 0, width, height)
    const { data } = this.ctx.getImageData(0, 0, width, height)
    this.pending = true
    this.worker.postMessage(
      {
        data,
        width,
        height,
        subject,
        strength,
        reset,
        generation: this.generation,
      },
      [data.buffer],
    )
  }
}
