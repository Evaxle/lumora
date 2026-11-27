export function trackPoint(
  previous: Uint8Array,
  next: Uint8Array,
  width: number,
  height: number,
  x: number,
  y: number,
) {
  const px = Math.round(x * (width - 1)),
    py = Math.round(y * (height - 1))
  if (px < 5 || py < 5 || px >= width - 5 || py >= height - 5) return
  let energy = 0
  for (let v = -4; v <= 4; v += 2)
    for (let u = -4; u <= 4; u += 2) {
      const i = (py + v) * width + px + u
      energy +=
        Math.abs(previous[i] - previous[i - 1]) +
        Math.abs(previous[i] - previous[i - width])
    }
  if (energy < 70) return
  let error = Infinity,
    dx = 0,
    dy = 0
  function search(u: number, v: number) {
    if (px + u < 4 || py + v < 4 || px + u >= width - 4 || py + v >= height - 4)
      return
    let total = 0
    for (let j = -4; j <= 4; j += 2)
      for (let i = -4; i <= 4; i += 2) {
        const k = (py + j) * width + px + i
        total += Math.abs(previous[k] - next[k + v * width + u])
      }
    const score = total / 25 + 0.22 * Math.hypot(u, v)
    if (score < error) {
      error = score
      dx = u
      dy = v
    }
  }
  for (let v = -8; v <= 8; v++) for (let u = -8; u <= 8; u++) search(u, v)
  if (error > 16) return
  return {
    x: (px + dx) / (width - 1),
    y: (py + dy) / (height - 1),
    motion: Math.hypot(dx, dy),
  }
}

export function aimAxis(value: number, previous: number) {
  if (previous === 1 / 3 && value < 0.61) return previous
  if (previous === 2 / 3 && value > 0.39) return previous
  return value < 0.5 ? 1 / 3 : 2 / 3
}
