import { clamp, surface } from './core'
export class Stabilizer {
  readonly canvas = surface(60, 42)
  readonly ctx = this.canvas.getContext('2d', { willReadFrequently: true })!
  previous?: Uint8ClampedArray
  x = 0
  y = 0
  at = 0
  reset() {
    this.previous = undefined
    this.x = this.y = this.at = 0
  }
  sample(video: HTMLVideoElement, now: number) {
    if (now - this.at < 70) return
    this.at = now
    this.ctx.drawImage(video, 0, 0, 60, 42)
    const d = this.ctx.getImageData(0, 0, 60, 42).data
    if (this.previous) {
      let cost = Infinity,
        dx = 0,
        dy = 0
      for (let iy = -3; iy <= 3; iy++)
        for (let ix = -4; ix <= 4; ix++) {
          let error = (ix * ix + iy * iy) * 2
          for (let y = 5; y < 37; y += 3)
            for (let x = 5; x < 55; x += 3)
              error += Math.abs(
                this.previous[(y * 60 + x) * 4 + 1] -
                  d[((y + iy) * 60 + x + ix) * 4 + 1],
              )
          if (error < cost) {
            cost = error
            dx = ix
            dy = iy
          }
        }
      this.x = clamp(this.x * 0.76 + dx / 60, -0.07, 0.07)
      this.y = clamp(this.y * 0.76 + dy / 42, -0.07, 0.07)
    }
    this.previous = d
  }
}
