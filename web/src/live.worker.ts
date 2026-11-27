import {
  Output,
  WebMOutputFormat,
  Mp4OutputFormat,
  CanvasSource,
  BufferTarget,
  canEncodeVideo,
  type VideoCodec,
} from 'mediabunny'
import { luma, motionPair, synthesize } from './flow'
let output: Output | undefined,
  target: BufferTarget,
  encoder: CanvasSource,
  canvas: OffscreenCanvas,
  small: OffscreenCanvas,
  previous: ImageData | undefined,
  priorPlane: Uint8Array | undefined,
  previousTime = 0,
  first = 0,
  lastDelta = 0.033,
  budget = 0,
  fps = 60,
  frames = 0,
  generated = 0,
  holds = 0,
  cost = 0,
  pairCount = 0,
  mp4 = false
let sequence = Promise.resolve()
self.onmessage = ({ data: m }) => {
  sequence = sequence.then(() => handle(m))
}
async function handle(m: any) {
  try {
    if (m.kind === 'start') {
      canvas = new OffscreenCanvas(m.width, m.height)
      small = new OffscreenCanvas(
        Math.min(80, m.width),
        Math.max(8, Math.round((80 * m.height) / m.width)),
      )
      fps = m.fps
      budget = m.budget
      const options = {
        width: m.width,
        height: m.height,
        bitrate: m.bitrate * 1e6,
      }
      let codec: VideoCodec | undefined
      for (const c of ['avc', 'vp9', 'vp8'] as const)
        if (await canEncodeVideo(c, options)) {
          codec = c
          break
        }
      if (!codec) throw Error('Worker encoder unavailable')
      mp4 = codec === 'avc'
      target = new BufferTarget()
      output = new Output({
        format: mp4 ? new Mp4OutputFormat() : new WebMOutputFormat(),
        target,
      })
      encoder = new CanvasSource(canvas, { codec, bitrate: options.bitrate })
      output.addVideoTrack(encoder)
      await output.start()
      self.postMessage({ ready: true })
      return
    }
    if (m.kind === 'end') {
      if (previous && output) {
        canvas.getContext('2d')!.putImageData(previous, 0, 0)
        await encoder.add(previousTime - first, lastDelta)
        frames++
        await output.finalize()
        self.postMessage(
          {
            done: true,
            buffer: target.buffer,
            mime: mp4 ? 'video/mp4' : 'video/webm',
            frames,
            generated,
            holds,
            seconds: previousTime - first + lastDelta,
            cost,
          },
          [target.buffer!] as any,
        )
      } else self.postMessage({ done: true })
      return
    }
    if (m.kind === 'frame') {
      const image: ImageBitmap = m.image
      const t = m.time,
        ctx = canvas.getContext('2d', { willReadFrequently: true })!,
        sc = small.getContext('2d', { willReadFrequently: true })!
      try {
        ctx.drawImage(image, 0, 0, canvas.width, canvas.height)
        sc.drawImage(image, 0, 0, small.width, small.height)
      } finally {
        image.close()
      }
      const current = ctx.getImageData(0, 0, canvas.width, canvas.height),
        plane = luma(sc.getImageData(0, 0, small.width, small.height).data),
        begin = performance.now()
      if (previous && t > previousTime) {
        const dt = t - previousTime,
          desired = Math.max(1, Math.round(dt * fps)),
          steps = Math.max(
            1,
            Math.min(
              8,
              desired,
              Math.floor((dt * 1000) / Math.max(2, cost || 4)),
            ),
          ),
          pair =
            steps > 1
              ? motionPair(priorPlane!, plane, small.width, small.height)
              : undefined,
          scratch = ctx.createImageData(canvas.width, canvas.height)
        for (let i = 0; i < steps; i++) {
          if (!i || !pair || pair.cut) {
            ctx.putImageData(previous, 0, 0)
            if (i) holds++
          } else {
            const method = synthesize(
              previous.data,
              current.data,
              canvas.width,
              canvas.height,
              pair,
              i / steps,
              scratch.data,
            )
            ctx.putImageData(scratch, 0, 0)
            if (method.includes('hold')) holds++
            else generated++
          }
          await encoder.add(previousTime - first + (dt * i) / steps, dt / steps)
          frames++
        }
        lastDelta = dt
        cost = 0.7 * cost + (0.3 * (performance.now() - begin)) / steps
        pairCount++
        if ((t - first) * m.bitrate * 125000 > budget)
          throw Error('Live derivative reached its memory budget')
      } else if (!previous) first = t
      previous = current
      priorPlane = plane
      previousTime = t
      self.postMessage({ next: true, frames, generated, cost, pairCount })
    }
  } catch (e) {
    await output?.cancel().catch(() => {})
    self.postMessage({ error: (e as Error).message })
  }
}
