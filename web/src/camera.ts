export type Caps = Record<
  string,
  { min: number; max: number; step?: number } | string[] | boolean[] | boolean
>
export class Camera {
  stream?: MediaStream
  generation = 0
  applied: Record<string, unknown> = {}
  flashMode = 'auto'
  flashModes: string[] = []
  startup = 0
  devices: MediaDeviceInfo[] = []
  constructor(readonly video: HTMLVideoElement) {}
  get track() {
    return this.stream?.getVideoTracks()[0]
  }
  get caps() {
    return (this.track?.getCapabilities?.() || {}) as unknown as Caps
  }
  get actual() {
    return this.track?.getSettings() || {}
  }
  stop() {
    this.generation++
    this.applied = {}
    this.flashModes = []
    this.stream?.getTracks().forEach((t) => t.stop())
    this.stream = undefined
    this.video.srcObject = null
  }
  async open(id: string, height: number, fps: number) {
    this.stop()
    const gen = this.generation,
      start = performance.now()
    if (!navigator.mediaDevices?.getUserMedia)
      throw Error('Camera requires HTTPS and a browser with camera access.')
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: {
        ...(id
          ? { deviceId: { exact: id } }
          : { facingMode: { ideal: 'environment' } }),
        width: { ideal: Math.round((height * 16) / 9) },
        height: { ideal: height },
        frameRate: { ideal: fps },
      },
    })
    if (gen !== this.generation || document.hidden) {
      stream.getTracks().forEach((t) => t.stop())
      return false
    }
    this.stream = stream
    this.video.srcObject = stream
    try {
      await this.video.play()
      this.devices = await navigator.mediaDevices.enumerateDevices()
    } catch (e) {
      if (gen !== this.generation) return false
      this.stop()
      throw e
    }
    const IC = (window as any).ImageCapture
    if (IC && this.track) {
      try {
        const caps = await new IC(this.track).getPhotoCapabilities()
        if (gen === this.generation) this.flashModes = caps.fillLightMode || []
      } catch {}
    }
    this.startup = performance.now() - start
    return gen === this.generation
  }
  async set(key: string, value: number | string | boolean) {
    if (!this.track || !(key in this.caps)) throw Error(key + ' unavailable')
    const next = { ...this.applied, [key]: value }
    await this.track.applyConstraints({
      ...this.track.getConstraints(),
      advanced: [next],
    })
    const actual = (this.actual as Record<string, unknown>)[key]
    if (
      actual !== undefined &&
      actual !== value &&
      !(
        typeof value === 'number' &&
        typeof actual === 'number' &&
        Math.abs(value - actual) < 0.01
      )
    )
      throw Error('Camera kept ' + key + ' at ' + actual)
    this.applied = next
  }
  async still() {
    const IC = (
      window as unknown as {
        ImageCapture?: new (t: MediaStreamTrack) => {
          getPhotoCapabilities?(): Promise<any>
          takePhoto(options?: Record<string, unknown>): Promise<Blob>
        }
      }
    ).ImageCapture
    if (IC && this.track) {
      try {
        const imageCapture = new IC(this.track)
        let opts: Record<string, unknown> = {}
        try {
          const pc = await imageCapture.getPhotoCapabilities?.()
          if (pc?.imageWidth?.max && pc.imageHeight?.max)
            opts = {
              imageWidth: pc.imageWidth.max,
              imageHeight: pc.imageHeight.max,
            }
          if (this.flashModes.includes(this.flashMode))
            opts.fillLightMode = this.flashMode
        } catch {}
        const original = await imageCapture
          .takePhoto(opts)
          .catch(() => imageCapture.takePhoto())
        const bitmap = await createImageBitmap(original, {
          imageOrientation: 'from-image',
        })
        return {
          image: bitmap as CanvasImageSource,
          w: bitmap.width,
          h: bitmap.height,
          original,
          close: () => bitmap.close(),
        }
      } catch {}
    }
    const w = this.video.videoWidth,
      h = this.video.videoHeight
    if (!w || !h) throw Error('Waiting for camera frames')
    const c = document.createElement('canvas')
    c.width = w
    c.height = h
    c.getContext('2d')!.drawImage(this.video, 0, 0)
    return {
      image: c as CanvasImageSource,
      w,
      h,
      original: undefined,
      close: () => {
        c.width = 1
        c.height = 1
      },
    }
  }
}
export const formats = () =>
  typeof MediaRecorder === 'undefined'
    ? []
    : [
        'video/mp4',
        'video/webm;codecs=vp9',
        'video/webm;codecs=vp8',
        'video/webm',
      ].filter((x) => MediaRecorder.isTypeSupported(x))
