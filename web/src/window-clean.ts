export function restoreGlass(image: ImageData, strength: number) {
  const { width, height, data } = image
  const cols = 8,
    rows = 8
  const bins = Array.from({ length: cols * rows }, () => new Uint32Array(32))
  for (let y = 0; y < height; y += 3)
    for (let x = 0; x < width; x += 3) {
      const i = (y * width + x) * 4,
        min = Math.min(data[i], data[i + 1], data[i + 2])
      bins[
        Math.floor((y * rows) / height) * cols + Math.floor((x * cols) / width)
      ][min >> 3]++
    }
  const veil = bins.map((hist) => {
    const threshold = hist.reduce((a, b) => a + b, 0) * 0.1
    let total = 0
    const bin = hist.findIndex((v) => (total += v) > threshold)
    return Math.min(48, Math.max(0, bin * 8 + 3) * 0.58) * strength
  })
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const col = Math.min(cols - 1, Math.max(0, (x * cols) / width - 0.5)),
        row = Math.min(rows - 1, Math.max(0, (y * rows) / height - 0.5))
      const a = Math.floor(col),
        b = Math.floor(row),
        fx = col - a,
        fy = row - b,
        nextX = Math.min(cols - 1, a + 1),
        nextY = Math.min(rows - 1, b + 1)
      const floor =
        (veil[b * cols + a] * (1 - fx) + veil[b * cols + nextX] * fx) *
          (1 - fy) +
        (veil[nextY * cols + a] * (1 - fx) + veil[nextY * cols + nextX] * fx) *
          fy
      const i = (y * width + x) * 4,
        lo = Math.min(data[i], data[i + 1], data[i + 2]),
        hi = Math.max(data[i], data[i + 1], data[i + 2])
      const glare =
        Math.max(0, (lo - 135) / 120) * Math.max(0, 1 - (hi - lo) / 42)
      for (let channel = 0; channel < 3; channel++) {
        const value = Math.max(
          0,
          ((data[i + channel] - floor) * 255) / (255 - floor),
        )
        data[i + channel] =
          value - (value - 120) * Math.max(0, glare) * strength * 0.26
      }
    }
  return image
}
