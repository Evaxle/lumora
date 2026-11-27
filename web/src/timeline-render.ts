import {
  Output,
  BufferTarget,
  Mp4OutputFormat,
  WebMOutputFormat,
  CanvasSource,
  AudioBufferSource,
  canEncodeVideo,
  canEncodeAudio,
  type VideoCodec,
} from 'mediabunny'
import { surface, clamp, blobOf, filename, delay } from './core'
import { packName, srAssets, packInstalled } from './packs'
import { Restoration } from './restoration'
import { Reader } from './frame-reader'
import {
  evaluate,
  sourceTime,
  lengthOf,
  validateProject,
  type Project,
  type Clip,
} from './project'
import { thumbnail } from './render'
import { put, type Item } from './store'
export class Composition {
  restoration = new Restoration()
  readers = new Map<number, Reader>()
  images = new Map<number, HTMLImageElement>()
  audio = new Map<number, AudioBuffer>()
  audioCtx?: AudioContext
  stats = { graphics: 0, captured: 0, generated: 0, held: 0 }
  inspection = ''
  current = 0
  constructor(
    readonly project: Project,
    readonly assets: Map<number, Item>,
    readonly edge: number,
  ) {}
  async reader(id: number) {
    let reader = this.readers.get(id)
    if (!reader) {
      const item = this.assets.get(id)
      if (!item) throw Error('Missing source media')
      reader = new Reader(item.blob)
      try {
        await reader.open(this.edge)
        this.readers.set(id, reader)
      } catch (e) {
        await reader.close()
        throw e
      }
    }
    return reader
  }
  async image(id: number) {
    let img = this.images.get(id)
    if (!img) {
      const item = this.assets.get(id)
      if (!item) throw Error('Missing image asset')
      img = new Image()
      const u = URL.createObjectURL(item.blob)
      try {
        img.src = u
        await img.decode()
        this.images.set(id, img)
      } finally {
        URL.revokeObjectURL(u)
      }
    }
    return img
  }
  async draw(canvas: HTMLCanvasElement, t: number) {
    const ctx = canvas.getContext('2d', { willReadFrequently: true })!,
      w = canvas.width,
      h = canvas.height
    ctx.fillStyle = '#000'
    ctx.fillRect(0, 0, w, h)
    let state = 'graphics',
      descriptions: string[] = []
    for (const c of [...this.project.clips].sort((a, b) => a.track - b.track)) {
      const u = t - c.start
      if (u < -0.000001 || u >= c.length - 0.0000001 || c.kind === 'Audio')
        continue
      let source: CanvasImageSource | undefined,
        sw = w,
        sh = h
      if (c.kind === 'Video') {
        const r = await this.reader(c.asset)
        source = await r.frame(
          sourceTime(c, u),
          this.project.interpolation,
          this.project.motionFPS,
        )
        sw = source.width
        sh = source.height
        descriptions.push(
          c.name +
            ' · ' +
            r.kind +
            ' · source ' +
            r.timestamp.toFixed(4) +
            ' s',
        )
        if (state === 'graphics' || r.kind !== 'captured') state = r.kind
      }
      if (c.kind === 'Image') {
        const i = await this.image(c.asset)
        source = i
        sw = i.naturalWidth
        sh = i.naturalHeight
      }
      if (c.kind === 'Adjustment') {
        source = surface(w, h)
        source.getContext('2d')!.drawImage(canvas, 0, 0)
      }
      const fade = c.fade > 0 ? clamp(Math.min(u, c.length - u) / c.fade) : 1,
        alpha = evaluate(c, 'opacity', u),
        factor =
          c.fit === 'cover'
            ? Math.max(w / sw, h / sh)
            : Math.min(w / sw, h / sh),
        scale =
          evaluate(c, 'scale', u) *
          (c.transition === 'Zoom' ? 1 + 0.15 * (1 - fade) : 1)
      ctx.save()
      ctx.globalAlpha = alpha * (c.transition === 'Dissolve' ? fade : 1)
      ctx.globalCompositeOperation = c.blend
      if (c.transition === 'Wipe' && fade < 1) {
        ctx.beginPath()
        ctx.rect(0, 0, w * fade, h)
        ctx.clip()
      }
      ctx.translate(w * evaluate(c, 'x', u), h * evaluate(c, 'y', u))
      ctx.rotate((evaluate(c, 'rotation', u) * Math.PI) / 180)
      ctx.scale(scale * (c.mirror ? -1 : 1), scale)
      const ev = evaluate(c, 'exposure', u),
        sat = evaluate(c, 'saturation', u),
        blur = evaluate(c, 'blur', u)
      const filter =
        'brightness(' + 2 ** ev + ') saturate(' + sat + ') blur(' + blur + 'px)'
      if ('filter' in ctx) ctx.filter = filter
      if (source)
        ctx.drawImage(
          source,
          (-sw * factor) / 2,
          (-sh * factor) / 2,
          sw * factor,
          sh * factor,
        )
      else if (c.kind === 'Text') {
        ctx.textAlign = 'center'
        ctx.textBaseline = 'middle'
        ctx.font =
          '600 ' + Math.round(h * 0.075) + 'px -apple-system, sans-serif'
        ctx.fillStyle = c.color
        ctx.fillText(c.text, 0, 0, w * 0.96)
      } else {
        ctx.fillStyle = c.color
        ctx.fillRect(-w / 2, -h / 2, w, h)
      }
      ctx.restore()
      if (c.effect !== 'None' && c.intensity > 0) {
        ctx.save()
        const v = c.intensity
        if (c.effect === 'Vignette') {
          const g = ctx.createRadialGradient(
            w / 2,
            h / 2,
            h * 0.15,
            w / 2,
            h / 2,
            Math.hypot(w, h) / 2,
          )
          g.addColorStop(0, 'transparent')
          g.addColorStop(1, 'rgba(0,0,0,' + v + ')')
          ctx.fillStyle = g
          ctx.fillRect(0, 0, w, h)
        }
        if (c.effect === 'Letterbox') {
          const height = Math.max(0, (h - w / 2.39) / 2) * v
          ctx.fillStyle = '#000'
          ctx.fillRect(0, 0, w, height)
          ctx.fillRect(0, h - height, w, height)
        }
        if (c.effect === 'Light leak') {
          const g = ctx.createLinearGradient(0, 0, w * 0.65, h * 0.2)
          g.addColorStop(0, 'rgba(244,98,40,' + v * 0.65 + ')')
          g.addColorStop(1, 'transparent')
          ctx.globalCompositeOperation = 'screen'
          ctx.fillStyle = g
          ctx.fillRect(0, 0, w, h)
        }
        if (c.effect === 'Film grain') {
          const d = ctx.getImageData(0, 0, w, h)
          let seed = Math.floor(t * 1000) + 37
          for (let i = 0; i < d.data.length; i += 4) {
            seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
            const noise = (seed / 4294967296 - 0.5) * 38 * v
            for (let k = 0; k < 3; k++) d.data[i + k] += noise
          }
          ctx.putImageData(d, 0, 0)
        }
        ctx.restore()
      }
    }
    if (this.project.noise || this.project.flicker)
      this.restoration.render(
        canvas,
        t,
        this.project.fps,
        this.project.noise || 0,
        this.project.flicker || 0,
      )
    this.inspection = descriptions.join('\n')
    if (state === 'graphics') this.stats.graphics++
    else if (state === 'captured') this.stats.captured++
    else if (state.includes('hold')) this.stats.held++
    else this.stats.generated++
    this.current = t
  }
  async prepareAudio(budget: number) {
    let bytes = 0
    for (const c of this.project.clips) {
      if (
        !['Audio', 'Video'].includes(c.kind) ||
        c.muted ||
        this.audio.has(c.asset)
      )
        continue
      const item = this.assets.get(c.asset)
      if (!item) throw Error('Missing audio source')
      const reader = await this.reader(c.asset)
      if (!reader.audio) continue
      bytes += reader.duration * 48000 * 2 * 4 + item.blob.size
      if (bytes > budget / 2)
        throw Error(
          'Decoded audio exceeds memory budget. Trim the source or render with audio disabled.',
        )
      this.audioCtx ??= new AudioContext()
      this.audio.set(
        c.asset,
        await this.audioCtx.decodeAudioData(await item.blob.arrayBuffer()),
      )
    }
  }
  async mix(start: number, length: number) {
    const sr = 48000,
      frames = Math.max(1, Math.round(length * sr)),
      ctx = new OfflineAudioContext(2, frames, sr)
    for (const c of this.project.clips) {
      const data = this.audio.get(c.asset)
      if (
        !data ||
        c.muted ||
        start + length <= c.start ||
        start >= c.start + c.length
      )
        continue
      const buffer = ctx.createBuffer(2, frames, sr)
      for (let ch = 0; ch < 2; ch++) {
        const dst = buffer.getChannelData(ch),
          src = data.getChannelData(Math.min(ch, data.numberOfChannels - 1))
        for (let n = 0; n < frames; n++) {
          const u = start + n / sr - c.start
          if (
            u < 0 ||
            u >= c.length ||
            c.freeze ||
            evaluate(c, 'speed', u) < 0.125
          )
            continue
          const at = sourceTime(c, u) * data.sampleRate,
            idx = Math.floor(at)
          if (idx + 1 >= src.length) continue
          const sample = src[idx] + (src[idx + 1] - src[idx]) * (at - idx),
            fade = c.fade ? clamp(Math.min(u, c.length - u) / c.fade) : 1
          dst[n] =
            Math.abs(sample) < c.gate
              ? 0
              : sample * fade * evaluate(c, 'volume', u)
        }
      }
      const source = ctx.createBufferSource()
      source.buffer = buffer
      let node: AudioNode = source
      for (const [type, frequency] of [
        ['highpass', c.highpass],
        ['lowpass', c.lowpass],
      ] as const) {
        if (frequency <= 0 || frequency >= 22000) continue
        const f = ctx.createBiquadFilter()
        f.type = type
        f.frequency.value = frequency
        node.connect(f)
        node = f
      }
      if (c.compress) {
        const comp = ctx.createDynamicsCompressor()
        comp.threshold.value = -18
        comp.ratio.value = 4
        node.connect(comp)
        node = comp
      }
      const pan = ctx.createStereoPanner()
      pan.pan.value = c.pan
      node.connect(pan)
      pan.connect(ctx.destination)
      source.start()
    }
    return ctx.startRendering()
  }
  async close() {
    await Promise.all([...this.readers.values()].map((r) => r.close()))
    await this.audioCtx?.close()
    this.readers.clear()
    this.images.clear()
    this.audio.clear()
  }
}
export async function renderMovie(
  p: Project,
  assets: Map<number, Item>,
  budgetMB: number,
  checkpoint: (done: number, total: number) => Promise<void>,
  jobId: string,
) {
  validateProject(p)
  const duration = lengthOf(p),
    count = Math.ceil(duration * p.fps)
  if (!count) throw Error('The timeline is empty')
  const bytes = (duration * (p.bitrate * 1e6 + 192000)) / 8,
    estimate = await navigator.storage?.estimate?.(),
    free = (estimate?.quota || Infinity) - (estimate?.usage || 0),
    budget = budgetMB * 1048576
  if (bytes * 1.4 + p.width * p.height * 32 > Math.min(budget, free))
    throw Error(
      'Output exceeds the current memory or storage budget. Reduce duration, size or bitrate before rendering.',
    )
  const codecs: VideoCodec[] =
    p.codec === 'Auto' ? ['avc', 'vp9', 'vp8', 'av1'] : [p.codec as VideoCodec]
  let codec: VideoCodec | undefined
  const sound =
    p.audio &&
    p.clips.some((c) => !c.muted && ['Audio', 'Video'].includes(c.kind))
  for (const v of codecs)
    if (
      ('Auto' !== p.codec ||
        !sound ||
        (await canEncodeAudio(v === 'avc' || v === 'hevc' ? 'aac' : 'opus', {
          numberOfChannels: 2,
          sampleRate: 48000,
          bitrate: 192000,
        }))) &&
      (await canEncodeVideo(v, {
        width: p.width,
        height: p.height,
        bitrate: p.bitrate * 1e6,
        frameRate: p.fps,
      }))
    ) {
      codec = v
      break
    }
  if (!codec)
    throw Error(
      'No verified encoder for this output size. Choose a smaller resolution or another codec.',
    )
  const mp4 = codec === 'avc' || codec === 'hevc',
    target = new BufferTarget(),
    o = new Output({
      format: mp4 ? new Mp4OutputFormat() : new WebMOutputFormat(),
      target,
    }),
    canvas = surface(p.width, p.height),
    v = new CanvasSource(canvas, {
      codec,
      bitrate: p.bitrate * 1e6,
      keyFrameInterval: 2,
    }),
    comp = new Composition(p, assets, Math.max(p.width, p.height))
  let neural: Worker | undefined
  const input = p.neural
    ? surface(
        Math.max(8, Math.ceil(p.width / 2)),
        Math.max(8, Math.ceil(p.height / 2)),
      )
    : canvas
  let started = false
  try {
    if (p.neural) {
      if (!(await packInstalled()))
        throw Error('Install Photo Enhance before neural video export')
      neural = new Worker(new URL('./sr.worker.ts', import.meta.url))
    }
    o.addVideoTrack(v, { frameRate: p.fps })
    if (p.audio) await comp.prepareAudio(budget)
    let a: AudioBufferSource | undefined
    if (comp.audio.size) {
      const codec = mp4 ? 'aac' : 'opus'
      if (
        !(await canEncodeAudio(codec, {
          numberOfChannels: 2,
          sampleRate: 48000,
          bitrate: 192000,
        }))
      )
        throw Error(
          'Audio encoder unavailable. Choose a different container or explicitly disable audio.',
        )
      a = new AudioBufferSource({ codec, bitrate: 192000 })
      o.addAudioTrack(a)
    }
    await o.start()
    started = true
    let audioAt = 0
    const begin = performance.now()
    for (let n = 0; n < count; n++) {
      await checkpoint(n, count)
      const t = n / p.fps
      await comp.draw(input, t)
      if (neural) {
        const bitmap = await createImageBitmap(input)
        const result = await new Promise<ImageBitmap>((ok, no) => {
          neural!.onerror = (e) => no(Error(e.message))
          neural!.onmessage = ({ data: m }) => {
            if (m.error) no(Error(m.error))
            if (m.bitmap) ok(m.bitmap)
          }
          neural!.postMessage(
            {
              blob: bitmap,
              w: p.width,
              h: p.height,
              budget,
              bitmap: true,
              strength: p.neural,
              pack: packName,
              urls: srAssets.map((a) => a.url),
            },
            [bitmap],
          )
        })
        canvas.getContext('2d')!.drawImage(result, 0, 0)
        result.close()
      }
      await v.add(t, Math.min(1 / p.fps, duration - t))
      if (a && (t - audioAt >= 1 || n === count - 1)) {
        const end = n === count - 1 ? duration : Math.floor(t)
        await a.add(await comp.mix(audioAt, end - audioAt))
        audioAt = end
      }
      if (n % 4 === 0) await delay(0)
    }
    await o.finalize()
    started = false
    const blob = new Blob([target.buffer!], {
      type: mp4 ? 'video/mp4' : 'video/webm',
    })
    const id = await put({
      blob,
      name: filename(
        blob,
        p.name.replace(/[^\w -]/g, '').slice(0, 45) || 'Lumora-edit',
      ),
      thumb: await blobOf(thumbnail(canvas)),
      date: Date.now(),
      meta: {
        jobId,
        project: p.id,
        width: p.width,
        height: p.height,
        exportFPS: p.fps,
        playbackFPS: p.fps,
        motionSamplingTarget: p.motionFPS,
        duration,
        codec,
        neuralReconstruction: p.neural || 0,
        renderSeconds: (performance.now() - begin) / 1000,
        compositionFrames: comp.stats,
        sourceFPS: [...comp.readers.values()].map((r) => r.fps),
      },
    })
    return id
  } finally {
    neural?.terminate()
    if (started) await o.cancel().catch(() => {})
    await comp.close()
  }
}
