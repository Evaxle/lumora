import { clamp, profiles, type Grade } from './core'
export type Cube = {
  size: number
  values: Float32Array
  min: number[]
  max: number[]
}
export function parseCube(text: string): Cube {
  let size = 0
  const values: number[] = []
  let min = [0, 0, 0],
    max = [1, 1, 1]
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.split('#')[0].trim()
    if (!line || line.startsWith('TITLE')) continue
    const [tag, ...rest] = line.split(/\s+/)
    if (tag === 'LUT_3D_SIZE') {
      size = Number(rest[0])
      continue
    }
    if (tag === 'DOMAIN_MIN') {
      min = rest.map(Number)
      continue
    }
    if (tag === 'DOMAIN_MAX') {
      max = rest.map(Number)
      continue
    }
    const row = [tag, ...rest].map(Number)
    if (row.length !== 3 || row.some((n) => !Number.isFinite(n)))
      throw Error('Invalid 3D .cube row')
    values.push(...row)
  }
  if (
    !Number.isInteger(size) ||
    size < 2 ||
    size > 65 ||
    values.length !== size ** 3 * 3 ||
    min.length !== 3 ||
    max.length !== 3 ||
    min.some(
      (v, i) => !Number.isFinite(v) || !Number.isFinite(max[i]) || v >= max[i],
    )
  )
    throw Error('Expected a complete 2–65 point 3D LUT')
  return { size, values: new Float32Array(values), min, max }
}
function sample(c: Cube, r: number, g: number, b: number, out: number[]) {
  const p = [r, g, b].map(
    (v, i) => clamp((v - c.min[i]) / (c.max[i] - c.min[i])) * (c.size - 1),
  )
  out.fill(0)
  for (let z = 0; z < 2; z++)
    for (let y = 0; y < 2; y++)
      for (let x = 0; x < 2; x++) {
        const v = [x, y, z],
          pos = v.map((n, i) => Math.min(c.size - 1, Math.floor(p[i]) + n)),
          weight = v.reduce(
            (w, n, i) => w * (n ? p[i] % 1 : 1 - (p[i] % 1)),
            1,
          ),
          base = 3 * (pos[0] + c.size * (pos[1] + c.size * pos[2]))
        for (let i = 0; i < 3; i++) out[i] += c.values[base + i] * weight
      }
}
export function buildGrade(g: Grade, cube?: Cube) {
  const n = 17,
    l = profiles[g.profile] || profiles.Original,
    table = new Uint8Array(n * n * n * 4),
    out = [0, 0, 0],
    mix = g.intensity
  for (let b = 0; b < n; b++)
    for (let y = 0; y < n; y++)
      for (let r = 0; r < n; r++) {
        let rgb = [r, y, b].map((x) => x / (n - 1))
        let lum = 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2],
          sat =
            g.saturation * (1 + (l[1] - 1) * mix) +
            g.vibrance * (1 - Math.max(...rgb) + Math.min(...rgb))
        let shift =
          g.shadows * (1 - lum) ** 3 +
          g.highlights * lum ** 3 +
          g.blacks * (1 - lum) ** 8 +
          g.whites * lum ** 8
        rgb = rgb.map((v, i) => {
          const warm = (g.temperature + l[2] * mix) * (1 - i)
          return (
            clamp(
              ((lum + (v - lum) * sat - 0.5) *
                g.contrast *
                (1 + (l[0] - 1) * mix) +
                0.5 +
                warm +
                shift +
                (i === 1 ? -1 : 0.5) * g.tint +
                l[3] * mix * (1 - lum)) *
                2 ** g.exposure,
            ) **
              (1 / g.gamma) *
            [g.red, g.green, g.blue][i]
          )
        })
        if (g.hue) {
          const a = (g.hue * Math.PI) / 180,
            cs = Math.cos(a),
            sn = Math.sin(a),
            [R, G, B] = rgb
          rgb = [
            (0.213 + 0.787 * cs - 0.213 * sn) * R +
              (0.715 - 0.715 * cs - 0.715 * sn) * G +
              (0.072 - 0.072 * cs + 0.928 * sn) * B,
            (0.213 - 0.213 * cs + 0.143 * sn) * R +
              (0.715 + 0.285 * cs + 0.14 * sn) * G +
              (0.072 - 0.072 * cs - 0.283 * sn) * B,
            (0.213 - 0.213 * cs - 0.787 * sn) * R +
              (0.715 - 0.715 * cs + 0.715 * sn) * G +
              (0.072 + 0.928 * cs + 0.072 * sn) * B,
          ]
        }
        const max = Math.max(...rgb),
          min = Math.min(...rgb),
          delta = max - min,
          hue =
            delta === 0
              ? 0
              : ((max === rgb[0]
                  ? (rgb[1] - rgb[2]) / delta
                  : max === rgb[1]
                    ? 2 + (rgb[2] - rgb[0]) / delta
                    : 4 + (rgb[0] - rgb[1]) / delta) *
                  60 +
                  360) %
                360
        const colorDistance = Math.abs(((hue - g.selectHue + 540) % 360) - 180),
          selection =
            Math.max(0, 1 - colorDistance / g.selectWidth) *
            Math.min(1, delta * 8)
        rgb = rgb.map((v, i) => {
          const low = 4 * v * (1 - v) ** 3,
            high = 4 * v ** 3 * (1 - v),
            mid = 4 * v * (1 - v)
          const wheel = (h: number) => Math.cos(((h - i * 120) * Math.PI) / 180)
          return (
            v +
            g.curveLow * low +
            g.curveHigh * high +
            [g.redCurve, g.greenCurve, g.blueCurve][i] * mid +
            wheel(g.shadowHue) * g.shadowTone * (1 - lum) ** 2 +
            wheel(g.highlightHue) * g.highlightTone * lum ** 2 +
            selection * ((v - lum) * g.selectSat + g.selectLight) +
            (v - 0.5) * g.dehaze * 0.35
          )
        })
        if (cube) {
          sample(cube, ...(rgb as [number, number, number]), out)
          rgb = rgb.map((v, i) => v + (out[i] - v) * mix)
        }
        const k = (r + n * (y + n * b)) * 4
        rgb.forEach((v, i) => (table[k + i] = Math.round(clamp(v) * 255)))
        table[k + 3] = 255
      }
  return table
}
