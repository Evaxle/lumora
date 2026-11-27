export function maskTarget(mask: HTMLCanvasElement) {
  const { width, height } = mask
  const alpha = mask.getContext('2d')!.getImageData(0, 0, width, height).data
  let x = 0,
    y = 0,
    weight = 0,
    top = height
  for (let v = 0; v < height; v += 2)
    for (let u = 0; u < width; u += 2) {
      const a = alpha[(v * width + u) * 4 + 3]
      if (a < 158) continue
      weight += a
      x += u * a
      y += v * a
      top = Math.min(v, top)
    }
  if (weight < width * height * 0.5) return undefined
  return { x: x / (weight * width), y: (y / weight + top) / (2 * height) }
}

export function lightPortrait(
  foreground: HTMLCanvasElement,
  target: { x: number; y: number } | undefined,
  look: string,
  amount: number,
  warmth: number,
) {
  const { width: w, height: h } = foreground
  const ctx = foreground.getContext('2d')!
  if (warmth) {
    ctx.save()
    ctx.globalCompositeOperation = 'source-atop'
    ctx.fillStyle =
      warmth > 0
        ? 'rgba(242,149,69,' + warmth * 0.1 + ')'
        : 'rgba(114,177,248,' + -warmth * 0.1 + ')'
    ctx.fillRect(0, 0, w, h)
    ctx.restore()
  }
  if (look !== 'Natural' && amount > 0) {
    const x = (target?.x ?? 0.5) * w,
      y = (target?.y ?? 0.34) * h
    const radius = Math.max(w, h) * (look === 'Spotlight' ? 0.32 : 0.66)
    const lightX =
      x +
      (look === 'Left softbox' ? -0.26 : look === 'Right softbox' ? 0.26 : 0) *
        w
    ctx.save()
    ctx.globalCompositeOperation = 'source-atop'
    const gradient = ctx.createRadialGradient(lightX, y, 0, lightX, y, radius)
    const tint =
      warmth > 0.15
        ? '255,220,187'
        : warmth < -0.15
          ? '204,226,255'
          : '255,244,231'
    gradient.addColorStop(
      0,
      'rgba(' +
        tint +
        ',' +
        amount * (look === 'Spotlight' ? 0.31 : 0.22) +
        ')',
    )
    gradient.addColorStop(0.58, 'rgba(' + tint + ',' + amount * 0.06 + ')')
    gradient.addColorStop(
      1,
      look === 'Spotlight'
        ? 'rgba(0,0,0,' + amount * 0.32 + ')'
        : 'transparent',
    )
    ctx.fillStyle = gradient
    ctx.fillRect(0, 0, w, h)
    ctx.restore()
  }
}
