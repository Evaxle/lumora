export interface Field {
  w: number
  h: number
  cols: number
  rows: number
  dx: Float32Array
  dy: Float32Array
  error: Float32Array
}
export function luma(data: Uint8ClampedArray) {
  const y = new Uint8Array(data.length / 4)
  for (let j = 0; j < y.length; j++) {
    const i = j * 4
    y[j] = (54 * data[i] + 183 * data[i + 1] + 19 * data[i + 2]) >> 8
  }
  return y
}
export function motionField(
  a: Uint8Array,
  b: Uint8Array,
  w: number,
  h: number,
): Field {
  const cols = Math.ceil(w / 8),
    rows = Math.ceil(h / 8),
    dx = new Float32Array(cols * rows),
    dy = new Float32Array(dx.length),
    error = new Float32Array(dx.length)
  for (let by = 0; by < rows; by++)
    for (let bx = 0; bx < cols; bx++) {
      const x = Math.min(w - 1, bx * 8 + 4),
        y = Math.min(h - 1, by * 8 + 4)
      let best = Infinity,
        mx = 0,
        my = 0
      function search(step: number, radius: number) {
        const ox = mx,
          oy = my
        for (let j = -radius; j <= radius; j += step)
          for (let i = -radius; i <= radius; i += step) {
            const ux = ox + i,
              uy = oy + j
            let cost = 0,
              n = 0
            for (let v = -3; v <= 3; v += 2)
              for (let u = -3; u <= 3; u += 2) {
                const px = x + u,
                  py = y + v,
                  qx = px + ux,
                  qy = py + uy
                if (
                  px < 0 ||
                  py < 0 ||
                  qx < 0 ||
                  qy < 0 ||
                  px >= w ||
                  py >= h ||
                  qx >= w ||
                  qy >= h
                )
                  continue
                cost += Math.abs(a[py * w + px] - b[qy * w + qx])
                n++
              }
            if (n < 4) continue
            cost = cost / n + 0.08 * (Math.abs(ux) + Math.abs(uy))
            if (cost < best) {
              best = cost
              mx = ux
              my = uy
            }
          }
      }
      search(2, 6)
      search(1, 1)
      const k = by * cols + bx
      dx[k] = mx
      dy[k] = my
      error[k] = best
    }
  return { w, h, cols, rows, dx, dy, error }
}
export function motionPair(a: Uint8Array, b: Uint8Array, w: number, h: number) {
  const f = motionField(a, b, w, h),
    back = motionField(b, a, w, h),
    h1 = new Float32Array(32),
    h2 = new Float32Array(32)
  let residual = 0
  for (let i = 0; i < a.length; i++) {
    h1[a[i] >> 3]++
    h2[b[i] >> 3]++
    residual += Math.abs(a[i] - b[i])
  }
  let hist = 0
  for (let i = 0; i < 32; i++) hist += Math.abs(h1[i] - h2[i])
  const cut = hist / a.length > 1.05 && residual / a.length > 30
  return { f, back, cut }
}
export type MotionPair = ReturnType<typeof motionPair>
const bounded = (n: number, max: number) => Math.max(0, Math.min(max, n))
export function synthesize(
  a: Uint8ClampedArray,
  b: Uint8ClampedArray,
  w: number,
  h: number,
  p: MotionPair,
  t: number,
  out: Uint8ClampedArray,
) {
  if (p.cut) {
    out.set(t < 0.5 ? a : b)
    return 'cut hold'
  }
  const f = p.f,
    r = p.back,
    sx = w / f.w,
    sy = h / f.h
  let rejected = 0
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const k = Math.floor(y / sy / 8) * f.cols + Math.floor(x / sx / 8),
        fx = f.dx[k],
        fy = f.dy[k],
        bk =
          bounded(Math.floor((y / sy + fy) / 8), r.rows - 1) * r.cols +
          bounded(Math.floor((x / sx + fx) / 8), r.cols - 1),
        rx = r.dx[bk],
        ry = r.dy[bk],
        ok =
          Math.hypot(fx + rx, fy + ry) < 3.5 &&
          f.error[k] < 38 &&
          r.error[bk] < 38,
        i = (y * w + x) * 4
      if (!ok) {
        rejected++
        const source = t < 0.5 ? a : b
        for (let c = 0; c < 4; c++) out[i + c] = source[i + c]
        continue
      }
      const ai =
          (bounded(Math.round(y - fy * t * sy), h - 1) * w +
            bounded(Math.round(x - fx * t * sx), w - 1)) *
          4,
        bi =
          (bounded(Math.round(y - ry * (1 - t) * sy), h - 1) * w +
            bounded(Math.round(x - rx * (1 - t) * sx), w - 1)) *
          4
      for (let c = 0; c < 3; c++)
        out[i + c] = a[ai + c] * (1 - t) + b[bi + c] * t
      out[i + 3] = 255
    }
  if (rejected === w * h) return 'confidence hold'
  return rejected > w * h * 0.45 ? 'mixed confidence' : 'motion-compensated'
}
