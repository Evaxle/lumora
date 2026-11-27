import { clamp, surface } from './core'
import { luma, motionField, type Field } from './flow'

export interface SubjectRegion {
  x: number
  y: number
  width: number
  height: number
}

export function cameraMotion(field: Field, subject?: SubjectRegion) {
  const candidates: { x: number; y: number }[] = []
  for (let i = 0; i < field.dx.length; i++) {
    const x = ((i % field.cols) * 8 + 4) / field.w
    const y = (Math.floor(i / field.cols) * 8 + 4) / field.h
    if (field.error[i] > 19 || x < 0.1 || x > 0.9 || y < 0.1 || y > 0.9)
      continue
    if (
      subject &&
      Math.abs(x - subject.x) < subject.width * 0.6 &&
      Math.abs(y - subject.y) < subject.height * 0.6
    )
      continue
    candidates.push({ x: field.dx[i], y: field.dy[i] })
  }
  if (candidates.length < 5) return
  const middle = Math.floor(candidates.length / 2)
  const dx = candidates.map((p) => p.x).sort((a, b) => a - b)[middle]
  const dy = candidates.map((p) => p.y).sort((a, b) => a - b)[middle]
  const support =
    candidates.filter((p) => Math.hypot(p.x - dx, p.y - dy) <= 2.1).length /
    candidates.length
  if (support < 0.45) return
  return { x: dx / field.w, y: dy / field.h }
}

export class Stabilizer {
  readonly canvas = surface(80, 48)
  readonly ctx = this.canvas.getContext('2d', { willReadFrequently: true })!
  previous?: Uint8Array
  x = 0
  y = 0
  at = 0
  goalX = 0
  goalY = 0

  reset() {
    this.previous = undefined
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
    if (now - this.at < (pressure > 0.7 ? 85 : 45)) return
    if (now - this.at > 280) this.reset()
    this.at = now
    const { width, height } = this.canvas
    this.ctx.drawImage(video, 0, 0, width, height)
    const next = luma(this.ctx.getImageData(0, 0, width, height).data)
    if (this.previous) {
      let difference = 0
      for (let i = 0; i < next.length; i += 4)
        difference += Math.abs(next[i] - this.previous[i])
      const meanDifference = (difference * 4) / next.length
      const drift =
        meanDifference > 1 && meanDifference < 45
          ? cameraMotion(
              motionField(this.previous, next, width, height),
              subject,
            )
          : undefined
      this.goalX = clamp(
        this.goalX * 0.72 + (drift?.x ?? 0) * strength,
        -0.075,
        0.075,
      )
      this.goalY = clamp(
        this.goalY * 0.72 + (drift?.y ?? 0) * strength,
        -0.075,
        0.075,
      )
    }
    this.previous = next
  }
}
