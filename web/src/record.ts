import { type Prefs, filename, blobOf } from './core'
import { LiveDerivative } from './live'
import { Spool } from './spool'
import { formats } from './camera'
import { put } from './store'
import { thumbnail } from './render'
import { Muxer, ArrayBufferTarget } from 'mp4-muxer'
export class Recorder {
  live?: LiveDerivative
  readTiming?: () => unknown
  recorder?: MediaRecorder
  encoder?: VideoEncoder
  timed?: Awaited<ReturnType<typeof import('./timed-webm').timedWebm>>
  timedPending = new Set<Promise<void>>()
  timedFinished = false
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
    readonly native?: MediaStreamTrack,
  ) {}
  get elapsed() {
    return (
      ((this.pausedNow ? this.pauseStart : performance.now()) -
        this.startTime -
        this.paused) /
      1000
    )
  }
  closedInputs = false
  releaseInputs() {
    this.closedInputs = true
    this.audio?.getTracks().forEach((t) => t.stop())
    this.stream?.getTracks().forEach((t) => t.stop())
    if (this.ctx && this.ctx.state !== 'closed')
      void this.ctx.close().catch(() => {})
  }
  assertActive() {
    if (this.closedInputs || document.hidden) {
      this.releaseInputs()
      throw Error('Capture interrupted')
    }
  }
  async start() {
    this.assertActive()
    const p = this.p,
      c = this.canvas
    if (
      ['Time-lapse', 'Slow motion', 'Cinematic slow motion'].includes(p.mode)
    ) {
      if (typeof VideoEncoder === 'undefined')
        throw Error('Timed video encoding is unavailable in this browser')
      if (
        p.mode !== 'Time-lapse' &&
        (!this.actual.frameRate || this.actual.frameRate < 48)
      )
        throw Error(
          'Slow motion needs a negotiated camera rate of 48 fps or higher',
        )
      const config: VideoEncoderConfig = {
        codec: 'avc1.420034',
        width: c.width,
        height: c.height,
        framerate: p.mode === 'Cinematic slow motion' ? 24 : 30,
        bitrate: p.bitrate * 1e6,
      }
      if ((await VideoEncoder.isConfigSupported(config)).supported) {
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
        const { timedWebm } = await import('./timed-webm')
        this.timed = await timedWebm(c, config.bitrate!, config.framerate!)
        this.format = 'video/webm'
      }
      this.assertActive()
    } else {
      if ((!c.captureStream && !this.native) || !formats().length)
        throw Error('Framed video recording is unavailable on this browser')
      this.stream = this.native
        ? new MediaStream([this.native.clone()])
        : c.captureStream(Math.min(p.fps, this.actual.frameRate || p.fps))
      if (p.mic) {
        this.audio = await navigator.mediaDevices.getUserMedia({
          audio: p.micId
            ? { deviceId: { exact: p.micId }, channelCount: { ideal: 2 } }
            : { channelCount: { ideal: 2 } },
          video: false,
        })
        this.assertActive()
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
      this.assertActive()
      r.start(1000)
      if (
        p.processing !== 'Post-process' &&
        typeof createImageBitmap === 'function'
      ) {
        try {
          this.live = new LiveDerivative(p, c.width, c.height)
        } catch {}
      }
    }
    this.startTime = performance.now()
    this.nextFrame = this.startTime
  }
  needsFrame(now: number, position: number) {
    if (this.pausedNow || !this.startTime) return false
    if (this.encoder)
      return this.encoder.encodeQueueSize <= 2 && now >= this.nextFrame
    if (this.timed) return this.timedPending.size < 2 && now >= this.nextFrame
    if (this.native) return Boolean(this.live)
    const fps = Math.min(this.p.fps, this.actual.frameRate || this.p.fps)
    if (position + 0.003 < this.nextSourceFrame) return false
    const period = 1 / fps
    this.nextSourceFrame = Math.max(
      this.nextSourceFrame + period,
      position + period * 0.5,
    )
    return true
  }
  nextSourceFrame = 0
  frame(now: number) {
    if (this.pausedNow || !this.startTime) return
    if (this.encoder) {
      const playback = this.p.mode === 'Cinematic slow motion' ? 24 : 30
      if (this.encoder.encodeQueueSize > 2 || now < this.nextFrame) return
      this.nextFrame =
        this.p.mode === 'Time-lapse' ? now + this.p.interval * 1000 : now
      const frame = new VideoFrame(this.canvas, {
        timestamp: Math.round((this.frames * 1e6) / playback),
        duration: Math.round(1e6 / playback),
      })
      try {
        this.encoder.encode(frame, { keyFrame: this.frames % 60 === 0 })
      } finally {
        frame.close()
      }
    }
    if (this.timed) {
      this.nextFrame =
        this.p.mode === 'Time-lapse' ? now + this.p.interval * 1000 : now
      const submitted = this.timed
        .add(this.frames)
        .catch((e) => {
          this.failure = e.message
          this.fail(e)
        })
        .finally(() => this.timedPending.delete(submitted))
      this.timedPending.add(submitted)
      this.used = Math.max(this.used, this.elapsed * this.p.bitrate * 125000)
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
    const captureDuration = this.elapsed
    const outputFPS =
      this.encoder || this.timed
        ? this.p.mode === 'Cinematic slow motion'
          ? 24
          : 30
        : undefined
    const duration = outputFPS ? this.frames / outputFPS : captureDuration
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
      } else if (this.timed) {
        await Promise.all(this.timedPending)
        blob = await this.timed.finish()
        this.timedFinished = true
      } else {
        await this.encoder!.flush()
        this.mux!.finalize()
        blob = new Blob([this.target!.buffer], { type: 'video/mp4' })
      }
      if (!blob.size) throw Error('No video frames were saved')
      const originalId = await put({
        blob,
        name: filename(blob),
        date: Date.now(),
        thumb: await blobOf(thumbnail(this.canvas)),
        album: this.p.session,
        meta: {
          mode: this.p.mode,
          width: this.native ? this.actual.width : this.canvas.width,
          height: this.native ? this.actual.height : this.canvas.height,
          timing: this.readTiming?.(),
          directTrack: !!this.native,
          softwareStabilization: this.native ? 0 : this.p.stabilize,
          source: this.actual,
          requestedFPS:
            this.p.mode === 'Cinematic slow motion'
              ? Math.max(60, this.p.fps)
              : this.p.fps,
          submittedFrames: this.frames,
          outputFPS,
          measuredPreviewFPS:
            captureDuration > 0
              ? +(this.frames / captureDuration).toFixed(2)
              : undefined,
          duration,
          captureDuration,
          clipMarkers: this.markers,
          format: blob.type,
          audio: this.audio?.getAudioTracks()[0]?.getSettings(),
          bitrate: this.recorder?.videoBitsPerSecond,
          profile: this.p.grade.profile,
          interruption: this.failure || undefined,
        },
      })
      await this.spool?.discard()
      await this.live
        ?.finish(originalId, this.actual.frameRate)
        .catch((e) =>
          this.fail('Original saved. Motion derivative failed: ' + e.message),
        )
      this.live = undefined
    } finally {
      this.cleanup()
    }
  }
  cleanup() {
    if (this.timed && !this.timedFinished)
      void this.timed.cancel().catch(() => {})
    this.live?.destroy()
    this.releaseInputs()
    if (this.encoder && this.encoder.state !== 'closed') this.encoder.close()
    this.chunks = []
  }
}
