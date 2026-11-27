import { Reader } from './frame-reader'
import { addKey, sourceTime, type Clip } from './project'
import type { Item } from './store'
import { surface, clamp, delay } from './core'
export async function suggestEdits(item: Item, source: Clip) {
  const r = new Reader(item.blob)
  try {
    await r.open(160)
    const first = source.offset,
      end = Math.min(source.span, first + source.length),
      step = Math.max(0.25, (end - first) / 80),
      samples: {
        t: number
        score: number
        x: number
        y: number
        cut: boolean
      }[] = [],
      canvas = surface(80, 48),
      ctx = canvas.getContext('2d', { willReadFrequently: true })!
    let prev: Uint8ClampedArray | undefined
    for (let t = first; t < end; t += step) {
      const f = await r.frame(t, false, 30)
      ctx.drawImage(f, 0, 0, 80, 48)
      const d = ctx.getImageData(0, 0, 80, 48).data
      let light = 0,
        edges = 0,
        motion = 0,
        cx = 0,
        cy = 0
      for (let i = 324; i < d.length; i += 4) {
        const v = d[i + 1],
          edge = Math.min(
            100,
            Math.abs(v - d[i - 3]) + Math.abs(v - d[i - 319]),
          )
        edges += edge
        light += v
        cx += (edge * ((i / 4) % 80)) / 80
        cy += (edge * Math.floor(i / 320)) / 48
        if (prev) motion += Math.abs(v - prev[i + 1])
      }
      const n = d.length / 4 - 81
      const quality =
        1 -
        Math.abs(light / n - 120) / 150 +
        Math.min(0.65, edges / n / 55) -
        Math.max(0, motion / n - 20) / 90
      samples.push({
        t,
        score: quality,
        x: cx / Math.max(1, edges),
        y: cy / Math.max(1, edges),
        cut: motion / n > 55,
      })
      prev = d
      await delay(0)
    }
    if (!samples.length) throw Error('No frames available')
    const count = Math.max(1, Math.min(samples.length, Math.ceil(4 / step)))
    let start = 0,
      best = -Infinity
    for (let i = 0; i <= samples.length - count; i++) {
      const group = samples.slice(i, i + count),
        score = group.reduce((s, x) => s + x.score - (x.cut ? 0.5 : 0), 0)
      if (score > best) {
        best = score
        start = i
      }
    }
    const c = structuredClone(source)
    c.offset = samples[start].t
    c.length = Math.min(count * step, c.span - c.offset)
    c.keys.x = []
    c.keys.y = []
    c.value.speed = 1
    c.keys.speed = []
    c.fit = 'cover'
    for (const f of samples.slice(start, start + count)) {
      addKey(c, 'x', f.t - c.offset, clamp(1 - f.x, 0.25, 0.75), 'Ease in out')
      addKey(c, 'y', f.t - c.offset, clamp(1 - f.y, 0.25, 0.75), 'Ease in out')
    }
    return {
      clip: c,
      note:
        samples.length +
        ' sampled frames · ' +
        samples.filter((s) => s.cut).length +
        ' candidate cuts · suggested ' +
        c.length.toFixed(2) +
        ' s starting at ' +
        c.offset.toFixed(2) +
        ' s. Crop keys follow visual edge density.',
    }
  } finally {
    await r.close()
  }
}
export async function stabilize(
  item: Item,
  source: Clip,
  strength = 0.7,
  margin = 0.08,
) {
  const { luma, motionPair } = await import('./flow'),
    reader = new Reader(item.blob)
  try {
    await reader.open(128)
    const canvas = surface(96, 64),
      ctx = canvas.getContext('2d', { willReadFrequently: true })!,
      c = structuredClone(source)
    let previous: Uint8Array | undefined,
      x = 0,
      y = 0,
      averageX = 0,
      averageY = 0
    const interval = Math.max(0.12, c.length / 500)
    c.keys.x = []
    c.keys.y = []
    const zoom = 1 + 2 * margin
    c.value.scale *= zoom
    for (let u = 0; u < c.length; u += interval) {
      const frame = await reader.frame(sourceTime(c, u), false, 30)
      ctx.drawImage(frame, 0, 0, 96, 64)
      const plane = luma(ctx.getImageData(0, 0, 96, 64).data)
      if (previous) {
        const p = motionPair(previous, plane, 96, 64)
        if (p.cut) {
          x = y = averageX = averageY = 0
        } else {
          const dx: number[] = [],
            dy: number[] = []
          for (let k = 0; k < p.f.dx.length; k++)
            if (p.f.error[k] < 20) {
              dx.push(p.f.dx[k])
              dy.push(p.f.dy[k])
            }
          if (dx.length > 3) {
            x += dx.sort((a, b) => a - b)[dx.length >> 1] / 96
            y += dy.sort((a, b) => a - b)[dy.length >> 1] / 64
          }
          averageX += 0.18 * (x - averageX)
          averageY += 0.18 * (y - averageY)
        }
      }
      addKey(
        c,
        'x',
        u,
        source.value.x + clamp((averageX - x) * strength, -margin, margin),
        'Ease in out',
      )
      addKey(
        c,
        'y',
        u,
        source.value.y + clamp((averageY - y) * strength, -margin, margin),
        'Ease in out',
      )
      previous = plane
      await delay(0)
    }
    return c
  } finally {
    await reader.close()
  }
}
