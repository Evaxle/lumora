export function nightPlan(seconds: number, requested: number) {
  const long = seconds >= 30
  return {
    count: long
      ? Math.max(requested, Math.min(192, Math.ceil(seconds * 2)))
      : requested || Math.max(4, Math.ceil(seconds * 8)),
    edge: long ? 320 : 224,
    radius: seconds >= 60 ? 22 : long ? 16 : 10,
    tolerance: long ? 1.35 : 1.9,
  }
}

export function detail(luma: Uint8Array, w: number) {
  let score = 0
  for (let i = w + 1; i < luma.length; i += 3)
    score += Math.min(
      48,
      Math.abs(luma[i] - luma[i - 1]) + Math.abs(luma[i] - luma[i - w]),
    )
  return (score * 3) / luma.length
}

export function alignNight(
  reference: Uint8Array,
  next: Uint8Array,
  w: number,
  h: number,
  radius: number,
  tolerance: number,
) {
  const matches: {
    x: number
    y: number
    u: number
    v: number
    error: number
  }[] = []
  for (const fy of [0.25, 0.5, 0.75])
    for (const fx of [0.2, 0.4, 0.6, 0.8]) {
      const x = Math.round(w * fx),
        y = Math.round(h * fy)
      const search = Math.min(radius, x - 8, y - 8, w - x - 8, h - y - 8)
      if (search < 2) continue
      let texture = 0
      for (let j = -6; j <= 6; j += 3)
        for (let i = -6; i <= 6; i += 3) {
          const k = (y + j) * w + x + i
          texture +=
            Math.abs(reference[k] - reference[k - 2]) +
            Math.abs(reference[k] - reference[k - w * 2])
        }
      if (texture < 54) continue
      const cost = (u: number, v: number) => {
        let error = 0,
          bias = 0
        for (let j = -6; j <= 6; j += 3)
          for (let i = -6; i <= 6; i += 3) {
            const k = (y + j) * w + x + i
            const value = reference[k] - next[k + v * w + u]
            error += value * value
            bias += value
          }
        return (
          Math.sqrt(Math.max(0, error / 25 - (bias / 25) ** 2)) +
          Math.abs(bias) / 280
        )
      }
      let u = 0,
        v = 0,
        score = cost(0, 0)
      const step = search >= 15 ? 3 : 2
      const check = (a: number, b: number) => {
        if (Math.abs(a) > search || Math.abs(b) > search) return
        const e = cost(a, b)
        if (e < score) {
          u = a
          v = b
          score = e
        }
      }
      for (let j = -search; j <= search; j += step)
        for (let i = -search; i <= search; i += step) check(i, j)
      const cu = u,
        cv = v
      for (let j = -step; j <= step; j++)
        for (let i = -step; i <= step; i++) check(cu + i, cv + j)
      const refine = (before: number, after: number) =>
        Math.max(
          -0.5,
          Math.min(
            0.5,
            (before - after) /
              Math.max(0.0001, 2 * (before + after - 2 * score)),
          ),
        )
      if (score < 17 && Math.abs(u) < search && Math.abs(v) < search)
        matches.push({
          x: x - w / 2,
          y: y - h / 2,
          u: u + refine(cost(u - 1, v), cost(u + 1, v)),
          v: v + refine(cost(u, v - 1), cost(u, v + 1)),
          error: score,
        })
    }
  if (matches.length < 3) return
  let best:
    | { x: number; y: number; rotation: number; support: number; error: number }
    | undefined
  for (const a of matches)
    for (const b of matches) {
      const dx = b.x - a.x,
        dy = b.y - a.y,
        d2 = dx * dx + dy * dy
      if (d2 < 400) continue
      const rotation = ((b.v - a.v) * dx - (b.u - a.u) * dy) / d2
      if (Math.abs(rotation) > 0.09) continue
      const x = (a.u + a.y * rotation + (b.u + b.y * rotation)) / 2
      const y = (a.v - a.x * rotation + (b.v - b.x * rotation)) / 2
      const same = matches.filter(
        (m) =>
          Math.hypot(m.u - x + m.y * rotation, m.v - y - m.x * rotation) <
          tolerance,
      )
      const support = same.length,
        error = same.reduce((e, m) => e + m.error, 0) / support
      if (
        !best ||
        support > best.support ||
        (support === best.support && error < best.error)
      )
        best = { x, y, rotation, support, error }
    }
  return best && best.support >= Math.max(3, Math.ceil(matches.length * 0.55))
    ? best
    : undefined
}
