import {
  Input,
  ALL_FORMATS,
  BlobSource,
  CanvasSink,
  type WrappedCanvas,
} from 'mediabunny'
import { surface } from './core'
import { luma, motionPair, synthesize, type MotionPair } from './flow'
export class Reader {
  input: Input
  sink?: CanvasSink
  first = 0
  duration = 0
  fps = 0
  audio = false
  iterator?: AsyncGenerator<WrappedCanvas, void, unknown>
  a?: WrappedCanvas
  b?: WrappedCanvas
  pair?: MotionPair
  pixels?: [ImageData, ImageData]
  result?: HTMLCanvasElement
  kind = 'captured'
  timestamp = 0
  constructor(blob: Blob) {
    this.input = new Input({
      formats: ALL_FORMATS,
      source: new BlobSource(blob),
    })
  }
  async open(edge: number) {
    const v = await this.input.getPrimaryVideoTrack()
    this.audio = !!(await this.input.getPrimaryAudioTrack())
    this.duration = await this.input.computeDuration()
    if (v) {
      if (!(await v.canDecode()))
        throw Error('Source video codec cannot be decoded on this browser')
      this.first = await v.getFirstTimestamp()
      this.fps = (await v.computePacketStats(100)).averagePacketRate
      const w = await v.getDisplayWidth(),
        h = await v.getDisplayHeight(),
        s = Math.min(1, edge / Math.max(w, h))
      this.sink = new CanvasSink(v, {
        width: Math.max(1, Math.round(w * s)),
        height: Math.max(1, Math.round(h * s)),
        fit: 'contain',
        poolSize: 4,
      })
    }
    return this
  }
  async frame(time: number, interpolate: boolean, target: number) {
    if (!this.sink) throw Error('Video track missing')
    let t = time + this.first
    if (interpolate && target > 0)
      t = this.first + Math.floor(time * target + 1e-7) / target
    const tolerance = Math.min(0.00051, 0.05 / Math.max(this.fps, 1))
    if (
      !this.a ||
      t < this.a.timestamp - tolerance ||
      t - this.a.timestamp > 1
    ) {
      await this.iterator?.return()
      this.a = (await this.sink.getCanvas(t)) || undefined
      if (!this.a) throw Error('Missing source frame')
      this.iterator = this.sink.canvases(this.a.timestamp + 0.000001)
      this.b = (await this.iterator.next()).value || undefined
      while (this.b && this.b.timestamp <= this.a.timestamp + 0.000001)
        this.b = (await this.iterator.next()).value || undefined
      this.pair = undefined
    }
    while (this.b && this.b.timestamp <= t + tolerance) {
      this.a = this.b
      this.b = (await this.iterator!.next()).value || undefined
      this.pair = undefined
    }
    const a = this.a,
      b = this.b
    this.timestamp = a.timestamp - this.first
    this.kind = !b && t > a.timestamp + tolerance ? 'end hold' : 'captured'
    if (!interpolate || !b || Math.abs(t - a.timestamp) <= tolerance)
      return a.canvas
    const w = a.canvas.width,
      h = a.canvas.height
    if (!this.pair) {
      const small = surface(
          Math.min(96, w),
          Math.max(8, Math.round((Math.min(96, w) * h) / w)),
        ),
        ctx = small.getContext('2d', { willReadFrequently: true })!,
        big = surface(w, h),
        bc = big.getContext('2d', { willReadFrequently: true })!
      const planes = [a, b].map((v) => {
        ctx.drawImage(v.canvas, 0, 0, small.width, small.height)
        return luma(ctx.getImageData(0, 0, small.width, small.height).data)
      })
      this.pair = motionPair(planes[0], planes[1], small.width, small.height)
      this.pixels = [a, b].map((v) => {
        bc.drawImage(v.canvas, 0, 0)
        return bc.getImageData(0, 0, w, h)
      }) as [ImageData, ImageData]
      this.result = surface(w, h)
    }
    if (this.pair.cut) {
      this.kind = 'scene-cut hold'
      return a.canvas
    }
    const ctx = this.result!.getContext('2d')!,
      im = ctx.createImageData(w, h)
    this.kind = synthesize(
      this.pixels![0].data,
      this.pixels![1].data,
      w,
      h,
      this.pair,
      (t - a.timestamp) / (b.timestamp - a.timestamp),
      im.data,
    )
    ctx.putImageData(im, 0, 0)
    return this.result!
  }
  async close() {
    await this.iterator?.return()
    this.input.dispose()
    this.pair = undefined
    this.pixels = undefined
  }
}
