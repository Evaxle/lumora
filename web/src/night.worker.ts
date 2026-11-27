import { luma } from './flow'
import { alignNight, detail, nightPlan } from './night-align'

const linear = Float32Array.from({ length: 256 }, (_, i) =>
  i < 11 ? i / 3294.6 : ((i / 255 + 0.055) / 1.055) ** 2.4,
)
let frame: OffscreenCanvas,
  probe: OffscreenCanvas,
  anchor: Uint8Array | undefined,
  sum: Float32Array,
  weights: Uint8Array,
  accept = 0,
  anchorDetail = 0,
  seconds = 0,
  trails = false,
  style = '',
  total = 0,
  w = 0,
  h = 0
function add(bitmap: ImageBitmap) {
  const context = frame.getContext('2d', { willReadFrequently: true })!,
    small = probe.getContext('2d', { willReadFrequently: true })!
  small.drawImage(bitmap, 0, 0, probe.width, probe.height)
  const next = luma(small.getImageData(0, 0, probe.width, probe.height).data),
    score = detail(next, probe.width)
  const plan = nightPlan(seconds, 0),
    first = accept === 0
  let transform =
    anchor &&
    alignNight(
      anchor,
      next,
      probe.width,
      probe.height,
      plan.radius,
      plan.tolerance,
    )
  if (anchor && !transform && anchorDetail < 4 && score < 4) {
    let difference = 0
    for (let i = 0; i < next.length; i += 4)
      difference += Math.abs(next[i] - anchor[i])
    if (difference / Math.ceil(next.length / 4) < 2.7)
      transform = { x: 0, y: 0, rotation: 0, support: 0, error: 0 }
  }
  if (!first && (!transform || score < anchorDetail * 0.62) && !trails)
    return false
  if (first) {
    anchor = next
    anchorDetail = score
  }
  context.clearRect(0, 0, w, h)
  context.save()
  if (transform) {
    context.translate(
      w / 2 - (transform.x * w) / probe.width,
      h / 2 - (transform.y * h) / probe.height,
    )
    context.rotate(
      (((-transform.rotation * probe.width) / probe.height) * h) / w,
    )
    context.translate(-w / 2, -h / 2)
  }
  context.drawImage(bitmap, 0, 0, w, h)
  context.restore()
  const pixels = context.getImageData(0, 0, w, h).data
  const threshold =
    style === 'Portrait'
      ? 13
      : style === 'Concert'
        ? 20
        : seconds >= 30
          ? 19
          : 26
  for (let i = 0, j = 0; i < weights.length; i++, j += 4) {
    if (pixels[j + 3] < 250) continue
    const k = i * 3,
      count = weights[i]
    const light = linear[pixels[j + 1]]
    if (
      !trails &&
      count &&
      Math.abs(light - sum[k + 1]) >
        (threshold / 255) * Math.max(0.18, Math.sqrt(sum[k + 1]))
    )
      continue
    const weight = 1 / (count + 1)
    for (let c = 0; c < 3; c++) {
      const sample = linear[pixels[j + c]]
      sum[k + c] = trails
        ? Math.max(sum[k + c], sample)
        : sum[k + c] + (sample - sum[k + c]) * weight
    }
    weights[i]++
  }
  accept++
  return true
}
self.onmessage = ({ data: m }) => {
  try {
    if (m.kind === 'init') {
      ;({ w, h, seconds, style } = m)
      trails = ['Light trails', 'Fireworks'].includes(style)
      const edge = nightPlan(seconds, 0).edge
      frame = new OffscreenCanvas(w, h)
      probe = new OffscreenCanvas(
        Math.max(36, Math.round(edge * Math.min(1, w / h))),
        Math.max(36, Math.round(edge * Math.min(1, h / w))),
      )
      sum = new Float32Array(w * h * 3)
      weights = new Uint8Array(w * h)
      return
    }
    if (m.kind === 'frame') {
      total++
      try {
        add(m.image)
      } finally {
        m.image.close()
      }
      self.postMessage({ kind: 'progress', accept, total })
      return
    }
    if (!accept) throw Error('No usable Night frames')
    const context = frame.getContext('2d')!,
      output = context.createImageData(w, h)
    let average = 0
    for (let i = 1; i < sum.length; i += 111) average += sum[i]
    average /= Math.ceil(sum.length / 111)
    const gain =
      trails || style === 'Neutral stack'
        ? 1
        : Math.max(
            1,
            Math.min(3.1, Math.sqrt(0.065 / Math.max(0.002, average))),
          )
    const lookup = Uint8Array.from({ length: 8192 }, (_, i) => {
      const value = i / 8191
      const v = (value * gain) / (1 + value * (gain - 1))
      return Math.round(
        255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055),
      )
    })
    for (let i = 0, j = 0; i < sum.length; i += 3, j += 4) {
      for (let c = 0; c < 3; c++)
        output.data[j + c] =
          lookup[Math.min(8191, Math.round(sum[i + c] * 8191))]
      output.data[j + 3] = 255
    }
    context.putImageData(output, 0, 0)
    const image = frame.transferToImageBitmap()
    self.postMessage({ kind: 'done', accept, total, image }, [image] as any)
  } catch (e) {
    self.postMessage({ kind: 'error', error: (e as Error).message })
  }
}
