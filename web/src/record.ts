import { type Prefs, filename, blobOf } from './core'
import { Spool } from './spool'
import { formats } from './camera'
import { put } from './store'
import { thumbnail } from './render'
import { Muxer, ArrayBufferTarget } from 'mp4-muxer'
export class Recorder {
  recorder?: MediaRecorder
  encoder?: VideoEncoder
  mux?: Muxer<ArrayBufferTarget>
  target?: ArrayBufferTarget
  audio?: MediaStream
  ctx?: AudioContext
  analyzer?: AnalyserNode
  stream?: MediaStream
  chunks: Blob[] = []
  spool?: Spool
  used = 0
  startTime = 0
  paused = 0
  pauseStart = 0
  nextFrame = 0
  frames = 0
  markers: number[] = []
  pausedNow = false
  failure = ''
  format = ''
  constructor(
    readonly p: Prefs,
    readonly canvas: HTMLCanvasElement,
    readonly actual: MediaTrackSettings,
    readonly fail: (e: unknown) => void,
  ) {}
  get elapsed() {
    return (
      ((this.pausedNow ? this.pauseStart : performance.now()) -
        this.startTime -
        this.paused) /
      1000
    )
  }
  async start() {
    const p = this.p,
      c = this.canvas
    if (['Time-lapse', 'Slow motion'].includes(p.mode)) {
      if (typeof VideoEncoder === 'undefined')
        throw Error('Timed MP4 encoding is unavailable in this browser')
      if (
        p.mode === 'Slow motion' &&
        (!this.actual.frameRate || this.actual.frameRate < 48)
      )
        throw Error(
          'Slow motion needs a negotiated camera rate of 48 fps or higher',
        )
      const config: VideoEncoderConfig = {
        codec: 'avc1.420034',
        width: c.width,
        height: c.height,
        framerate: 30,
        bitrate: p.bitrate * 1e6,
      }
      if (!(await VideoEncoder.isConfigSupported(config)).supported)
        throw Error('H.264 timing control unavailable at this resolution')
      this.target = new ArrayBufferTarget()
      this.mux = new Muxer({
        target: this.target,
        video: { codec: 'avc', width: c.width, height: c.height },
        fastStart: 'in-memory',
        firstTimestampBehavior: 'offset',
      })
      this.encoder = new VideoEncoder({
        output: (chunk, meta) => {
          this.used += chunk.byteLength
          this.mux!.addVideoChunk(chunk, meta)
        },
        error: (e) => {
          this.failure = e.message
          this.fail(e)
        },
      })
      this.encoder.configure(config)
      this.format = 'video/mp4'
    } else {
      if (!c.captureStream || !formats().length)
        throw Error('Framed video recording is unavailable on this browser')
      this.stream = c.captureStream(
        Math.min(p.fps, this.actual.frameRate || p.fps),
      )
      if (p.mic) {
        this.audio = await navigator.mediaDevices.getUserMedia({
          audio: p.micId
            ? { deviceId: { exact: p.micId }, channelCount: { ideal: 2 } }
            : { channelCount: { ideal: 2 } },
          video: false,
        })
        this.audio.getAudioTracks().forEach((t) => this.stream!.addTrack(t))
        this.ctx = new AudioContext()
        this.analyzer = this.ctx.createAnalyser()
        this.analyzer.fftSize = 256
        this.ctx.createMediaStreamSource(this.audio).connect(this.analyzer)
      }
      this.format = formats().includes(p.encoder) ? p.encoder : formats()[0]
      const r = new MediaRecorder(this.stream, {
        mimeType: this.format,
        videoBitsPerSecond: p.bitrate * 1e6,
      })
      this.recorder = r
      this.format = r.mimeType || this.format
      this.spool = await Spool.create(this.format)
      r.ondataavailable = (e) => {
        if (e.data.size) {
          if (this.spool) this.spool.append(e.data)
          else this.chunks.push(e.data)
          this.used += e.data.size
        }
      }
      r.onerror = (e) => {
        this.failure = (e as ErrorEvent).message || 'Encoder interrupted'
        this.fail(this.failure)
      }
      r.start(1000)
    }
    this.startTime = performance.now()
    this.nextFrame = this.startTime
  }
  frame(now: number) {
    if (this.pausedNow || !this.startTime) return
    if (this.encoder) {
      if (this.encoder.encodeQueueSize > 2 || now < this.nextFrame) return
      this.nextFrame =
        this.p.mode === 'Time-lapse' ? now + this.p.interval * 1000 : now
      const frame = new VideoFrame(this.canvas, {
        timestamp: Math.round((this.frames * 1e6) / 30),
        duration: Math.round(1e6 / 30),
      })
      try {
        this.encoder.encode(frame, { keyFrame: this.frames % 60 === 0 })
      } finally {
        frame.close()
      }
    }
    this.frames++
  }
  level() {
    if (!this.analyzer) return ''
    const data = new Uint8Array(this.analyzer.fftSize)
    this.analyzer.getByteTimeDomainData(data)
    let rms = 0
    for (const n of data) rms += ((n - 128) / 128) ** 2
    return (
      ' · ' +
      Math.max(
        -60,
        Math.round(20 * Math.log10(Math.sqrt(rms / data.length) || 0.001)),
      ) +
      ' dBFS'
    )
  }
  pause() {
    if (this.pausedNow) {
      this.recorder?.resume()
      this.paused += performance.now() - this.pauseStart
      this.nextFrame = performance.now()
    } else {
      this.recorder?.pause()
      this.pauseStart = performance.now()
    }
    this.pausedNow = !this.pausedNow
  }
  async stop() {
    const duration = this.elapsed
    let blob: Blob
    try {
      if (this.recorder) {
        const r = this.recorder
        if (r.state !== 'inactive')
          await new Promise<void>((ok) => {
            r.addEventListener('stop', () => ok(), { once: true })
            r.stop()
          })
        blob = this.spool
          ? await this.spool.finish(this.format)
          : new Blob(this.chunks, { type: this.format })
      } else {
        await this.encoder!.flush()
        this.mux!.finalize()
        blob = new Blob([this.target!.buffer], { type: 'video/mp4' })
      }
      if (!blob.size) throw Error('No video frames were saved')
      await put({
        blob,
        name: filename(blob),
        date: Date.now(),
        thumb: await blobOf(thumbnail(this.canvas)),
        album: this.p.session,
        meta: {
          mode: this.p.mode,
          width: this.canvas.width,
          height: this.canvas.height,
          source: this.actual,
          requestedFPS: this.p.fps,
          submittedFrames: this.frames,
          outputFPS: this.encoder ? 30 : undefined,
          measuredPreviewFPS:
            duration > 0 ? +(this.frames / duration).toFixed(2) : undefined,
          duration,
          clipMarkers: this.markers,
          format: blob.type,
          audio: this.audio?.getAudioTracks()[0]?.getSettings(),
          bitrate: this.recorder?.videoBitsPerSecond,
          profile: this.p.grade.profile,
          interruption: this.failure || undefined,
        },
      })
      await this.spool?.discard()
    } finally {
      this.cleanup()
    }
  }
  cleanup() {
    this.audio?.getTracks().forEach((t) => t.stop())
    this.stream?.getTracks().forEach((t) => t.stop())
    this.ctx?.close().catch(() => {})
    if (this.encoder && this.encoder.state !== 'closed') this.encoder.close()
    this.chunks = []
  }
}
