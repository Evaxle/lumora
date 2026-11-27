import { surface, delay, clamp } from './core'
export async function stack(
  video: HTMLVideoElement,
  mode: string,
  seconds: number,
  active: () => boolean,
  progress: (s: string) => void,
) {
  const w = video.videoWidth,
    h = video.videoHeight,
    scale = Math.min(1, 2400 / Math.max(w, h)),
    out = surface(w * scale, h * scale),
    frame = surface(out.width, out.height),
    ctx = frame.getContext('2d', { willReadFrequently: true })!,
    dst = out.getContext('2d')!,
    small = surface(80, 60),
    sc = small.getContext('2d', { willReadFrequently: true })!
  let first: Uint8ClampedArray | undefined,
    count = 0
  const start = performance.now()
  do {
    if (!active()) throw Error('Capture interrupted')
    ctx.drawImage(video, 0, 0, frame.width, frame.height)
    sc.drawImage(frame, 0, 0, 80, 60)
    const d = sc.getImageData(0, 0, 80, 60).data
    let ox = 0,
      oy = 0,
      error = Infinity
    if (first && mode !== 'Long exposure' && mode !== 'Light trails') {
      for (let dy = -4; dy <= 4; dy++)
        for (let dx = -4; dx <= 4; dx++) {
          let e = 0
          for (let y = 6; y < 54; y += 3)
            for (let x = 6; x < 74; x += 3)
              e += Math.abs(
                first[(y * 80 + x) * 4 + 1] -
                  d[((y + dy) * 80 + x + dx) * 4 + 1],
              )
          if (e < error) {
            error = e
            ox = dx
            oy = dy
          }
        }
    } else if (!first) first = d
    if (count === 0 || error / 368 < 27 || mode !== 'Night') {
      dst.globalAlpha = mode === 'Light trails' ? 1 : 1 / (count + 1)
      dst.globalCompositeOperation =
        mode === 'Light trails' ? 'lighten' : 'source-over'
      dst.drawImage(frame, (-ox * out.width) / 80, (-oy * out.height) / 60)
      count++
    }
    progress('Stacking · ' + count + ' frames')
    await delay(95)
  } while (performance.now() - start < seconds * 1000)
  return out
}
export function fuse(images: HTMLCanvasElement[]) {
  const c = surface(images[0].width, images[0].height),
    ctx = c.getContext('2d')!,
    out = ctx.createImageData(c.width, c.height),
    all = images.map(
      (x) => x.getContext('2d')!.getImageData(0, 0, c.width, c.height).data,
    )
  for (let i = 0; i < out.data.length; i += 4) {
    let weights = 0,
      channels = [0, 0, 0]
    for (const d of all) {
      const y = (d[i] + 2 * d[i + 1] + d[i + 2]) / 1020,
        weight = 0.01 + Math.exp(-((y - 0.5) ** 2) / 0.045)
      weights += weight
      for (let k = 0; k < 3; k++) channels[k] += weight * d[i + k]
    }
    for (let k = 0; k < 3; k++)
      out.data[i + k] = clamp(channels[k] / weights, 0, 255)
    out.data[i + 3] = 255
  }
  ctx.putImageData(out, 0, 0)
  return c
}
