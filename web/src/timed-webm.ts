import {
  BufferTarget,
  CanvasSource,
  Output,
  WebMOutputFormat,
  canEncodeVideo,
} from 'mediabunny'

export async function timedWebm(
  canvas: HTMLCanvasElement,
  bitrate: number,
  frameRate: number,
) {
  const config = {
    width: canvas.width,
    height: canvas.height,
    bitrate,
    frameRate,
  }
  const codec = (await canEncodeVideo('vp8', config))
    ? 'vp8'
    : (await canEncodeVideo('vp9', config))
      ? 'vp9'
      : undefined
  if (!codec) throw Error('Timed capture needs a supported AVC or WebM encoder')
  const target = new BufferTarget()
  const output = new Output({ format: new WebMOutputFormat(), target })
  const frames = new CanvasSource(canvas, { codec, bitrate })
  output.addVideoTrack(frames, { frameRate })
  await output.start()
  return {
    add: (index: number) => frames.add(index / frameRate, 1 / frameRate),
    async finish() {
      await output.finalize()
      return new Blob([target.buffer!], { type: 'video/webm' })
    },
    cancel: () => output.cancel(),
  }
}
