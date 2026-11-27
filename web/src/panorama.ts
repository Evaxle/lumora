import { surface } from './core'
export class Panorama {
  frames: HTMLCanvasElement[] = []
  positions: number[] = []
  last?: Uint8ClampedArray
  add(video: HTMLVideoElement) {
    const scale = Math.min(1, 1400 / video.videoWidth),
      c = surface(video.videoWidth * scale, video.videoHeight * scale),
      ctx = c.getContext('2d')!
    ctx.drawImage(video, 0, 0, c.width, c.height)
    const probe = surface(120, 72),
      px = probe.getContext('2d')!
    px.drawImage(c, 0, 0, 120, 72)
    const data = px.getImageData(0, 0, 120, 72).data
    let offset = 0
    if (this.last) {
      let best = Infinity,
        second = Infinity
      for (let dx = 18; dx <= 86; dx++) {
        let error = 0,
          n = 0
        for (let y = 8; y < 64; y += 3)
          for (let x = 2; x < 117 - dx; x += 2) {
            const a = (y * 120 + x) * 4,
              b = (y * 120 + x + dx) * 4
            error +=
              Math.abs(data[a] - this.last[b]) +
              Math.abs(data[a + 1] - this.last[b + 1]) +
              Math.abs(data[a + 2] - this.last[b + 2])
            n += 3
          }
        error /= n
        if (error < best) {
          second = best
          best = error
          offset = dx
        } else second = Math.min(second, error)
      }
      if (best > 29 || second - best < 0.04)
        throw Error(
          'Overlap is unclear. Pan right with about half of the previous frame visible.',
        )
    }
    this.positions.push(
      (this.positions.at(-1) || 0) + Math.round((c.width * offset) / 120),
    )
    this.last = data
    this.frames.push(c)
  }
  stitch() {
    if (this.frames.length < 2)
      throw Error('Capture at least two overlapping frames')
    const first = this.frames[0],
      out = surface(this.positions.at(-1)! + first.width, first.height),
      ctx = out.getContext('2d')!
    this.frames.forEach((frame, i) => {
      if (!i) {
        ctx.drawImage(frame, 0, 0)
        return
      }
      const overlap = first.width - (this.positions[i] - this.positions[i - 1]),
        layer = surface(first.width, first.height),
        layerCtx = layer.getContext('2d')!
      layerCtx.drawImage(frame, 0, 0)
      layerCtx.globalCompositeOperation = 'destination-in'
      const g = layerCtx.createLinearGradient(0, 0, overlap, 0)
      g.addColorStop(0, 'transparent')
      g.addColorStop(1, 'black')
      layerCtx.fillStyle = g
      layerCtx.fillRect(0, 0, layer.width, layer.height)
      ctx.drawImage(layer, this.positions[i], 0)
    })
    return out
  }
}
