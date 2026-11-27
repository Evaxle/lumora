import { surface, clamp } from './core'
type Point = { x: number; y: number }
export function rectify(source: HTMLCanvasElement) {
  const probe = surface(140, (140 * source.height) / source.width),
    ctx = probe.getContext('2d')!
  ctx.drawImage(source, 0, 0, probe.width, probe.height)
  const { data } = ctx.getImageData(0, 0, probe.width, probe.height),
    bins = new Array<number>(256).fill(0),
    luma = new Uint8Array(data.length / 4)
  let sum = 0
  for (let j = 0; j < luma.length; j++) {
    const i = j * 4
    luma[j] = Math.round((data[i] + 2 * data[i + 1] + data[i + 2]) / 4)
    bins[luma[j]]++
    sum += luma[j]
  }
  let best = 0,
    threshold = 128,
    count = 0,
    total = 0
  for (let i = 0; i < 255; i++) {
    count += bins[i]
    total += i * bins[i]
    const rest = luma.length - count
    if (!rest || !count) continue
    const variance = count * rest * (total / count - (sum - total) / rest) ** 2
    if (variance > best) {
      best = variance
      threshold = i
    }
  }
  const corners: Point[] = [
    { x: 1, y: 1 },
    { x: 0, y: 1 },
    { x: 0, y: 0 },
    { x: 1, y: 0 },
  ]
  let seen = 0
  for (let j = 0; j < luma.length; j++) {
    if (luma[j] <= Math.max(88, threshold)) continue
    const x = (j % probe.width) / probe.width,
      y = Math.floor(j / probe.width) / probe.height
    seen++
    if (x + y < corners[0].x + corners[0].y) corners[0] = { x, y }
    if (x - y > corners[1].x - corners[1].y) corners[1] = { x, y }
    if (x + y > corners[2].x + corners[2].y) corners[2] = { x, y }
    if (y - x > corners[3].y - corners[3].x) corners[3] = { x, y }
  }
  if (seen < luma.length * 0.18 || seen > luma.length * 0.92) return source
  const p = corners.map((a) => ({
      x: a.x * source.width,
      y: a.y * source.height,
    })),
    dist = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y),
    w = Math.max(dist(p[0], p[1]), dist(p[3], p[2])),
    h = Math.max(dist(p[0], p[3]), dist(p[1], p[2]))
  if (w < 60 || h < 60) return source
  const c = surface(w, h),
    out = c.getContext('2d')!,
    input = surface(source.width, source.height),
    ic = input.getContext('2d')!
  ic.drawImage(source, 0, 0)
  const bytes = ic.getImageData(0, 0, input.width, input.height).data,
    im = out.createImageData(c.width, c.height)
  const dx1 = p[1].x - p[2].x,
    dx2 = p[3].x - p[2].x,
    dy1 = p[1].y - p[2].y,
    dy2 = p[3].y - p[2].y,
    dx3 = p[0].x - p[1].x + p[2].x - p[3].x,
    dy3 = p[0].y - p[1].y + p[2].y - p[3].y,
    det = dx1 * dy2 - dx2 * dy1
  if (Math.abs(det) < 1) return source
  const g = (dx3 * dy2 - dx2 * dy3) / det,
    k = (dx1 * dy3 - dx3 * dy1) / det
  for (let y = 0; y < c.height; y++)
    for (let x = 0; x < c.width; x++) {
      const u = x / c.width,
        v = y / c.height,
        z = g * u + k * v + 1,
        sx = clamp(
          ((p[1].x * (1 + g) - p[0].x) * u +
            (p[3].x * (1 + k) - p[0].x) * v +
            p[0].x) /
            z,
          0,
          input.width - 1,
        ),
        sy = clamp(
          ((p[1].y * (1 + g) - p[0].y) * u +
            (p[3].y * (1 + k) - p[0].y) * v +
            p[0].y) /
            z,
          0,
          input.height - 1,
        ),
        i = 4 * (y * c.width + x),
        f = 4 * (Math.round(sy) * input.width + Math.round(sx))
      im.data[i] = bytes[f]
      im.data[i + 1] = bytes[f + 1]
      im.data[i + 2] = bytes[f + 2]
      im.data[i + 3] = 255
    }
  out.putImageData(im, 0, 0)
  return c
}
