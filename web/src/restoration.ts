import { surface, clamp } from './core'
import { luma, motionPair } from './flow'
export class Restoration {
  plane?: Uint8Array
  previous?: ImageData
  time = -1
  mean = 0
  render(
    canvas: HTMLCanvasElement,
    time: number,
    fps: number,
    noise: number,
    flicker: number,
  ) {
    const w = canvas.width,
      h = canvas.height,
      ctx = canvas.getContext('2d')!,
      image = ctx.getImageData(0, 0, w, h),
      small = surface(
        Math.min(80, w),
        Math.max(8, Math.round((Math.min(80, w) * h) / w)),
      ),
      sc = small.getContext('2d')!
    sc.drawImage(canvas, 0, 0, small.width, small.height)
    const plane = luma(sc.getImageData(0, 0, small.width, small.height).data),
      mean = plane.reduce((a, b) => a + b, 0) / plane.length
    if (
      this.plane?.length === plane.length &&
      this.previous?.width === w &&
      this.previous.height === h &&
      time > this.time &&
      time - this.time <= 1.7 / fps
    ) {
      const pair = motionPair(plane, this.plane, small.width, small.height)
      if (!pair.cut) {
        const gain =
            1 +
            flicker * (clamp(this.mean / Math.max(2, mean), 0.85, 1.15) - 1),
          prev = this.previous.data,
          d = image.data
        for (let y = 0; y < h; y++)
          for (let x = 0; x < w; x++) {
            const i = (y * w + x) * 4,
              k =
                Math.floor((y * small.height) / h / 8) * pair.f.cols +
                Math.floor((x * small.width) / w / 8),
              px = Math.round(x + (pair.f.dx[k] * w) / small.width),
              py = Math.round(y + (pair.f.dy[k] * h) / small.height),
              j = (py * w + px) * 4
            const mix =
              px >= 0 &&
              py >= 0 &&
              px < w &&
              py < h &&
              pair.f.error[k] < 22 &&
              Math.abs(prev[j + 1] - d[i + 1]) < 24
                ? noise * 0.45
                : 0
            for (let c = 0; c < 3; c++)
              d[i + c] = (d[i + c] * (1 - mix) + prev[j + c] * mix) * gain
          }
        ctx.putImageData(image, 0, 0)
        this.mean = 0.85 * this.mean + 0.15 * mean
      } else this.mean = mean
    } else this.mean = mean
    this.plane = plane
    this.previous = image
    this.time = time
  }
}
