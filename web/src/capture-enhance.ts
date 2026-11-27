import { surface } from './core'
import { detailEfforts } from './capture-tools'
import { packInstalled, packName, srAssets } from './packs'

export class DetailWorker {
  readonly worker = new Worker(new URL('./sr.worker.ts', import.meta.url))
  pending = false
  private reject?: (error: Error) => void
  close() {
    this.reject?.(Error('Enhancement stopped'))
    this.worker.terminate()
  }
  async enhance(
    source: HTMLCanvasElement,
    effort: keyof typeof detailEfforts,
    preview: boolean,
  ) {
    if (this.pending) throw Error('Enhancement already in progress')
    this.pending = true
    const settings = detailEfforts[effort],
      edge = preview ? settings.live : settings.edge
    const step = Math.min(1, edge / Math.max(source.width, source.height))
    const sample = surface(source.width * step, source.height * step)
    sample
      .getContext('2d')!
      .drawImage(source, 0, 0, sample.width, sample.height)
    let timer = 0
    try {
      const bitmap = await createImageBitmap(sample)
      return await new Promise<ImageBitmap>((resolve, reject) => {
        this.reject = reject
        timer = window.setTimeout(
          () => {
            this.close()
          },
          preview ? 14000 : 45000,
        )
        this.worker.onerror = (e) => reject(Error(e.message))
        this.worker.onmessage = ({ data }) => {
          if (data.error) reject(Error(data.error))
          else if (data.bitmap) resolve(data.bitmap)
        }
        this.worker.postMessage(
          {
            blob: bitmap,
            bitmap: true,
            w: Math.round(sample.width * settings.scale),
            h: Math.round(sample.height * settings.scale),
            strength: settings.strength,
            pack: packName,
            urls: srAssets.map((a) => a.url),
            budget: 220e6,
          },
          [bitmap],
        )
      })
    } finally {
      clearTimeout(timer)
      this.reject = undefined
      this.pending = false
    }
  }
}
export { packInstalled }
export async function enhanceShot(
  source: HTMLCanvasElement,
  effort: keyof typeof detailEfforts,
  existing?: DetailWorker,
) {
  if (!(await packInstalled()))
    throw Error('Install the Photo Enhance pack in Camera settings')
  const worker = existing && !existing.pending ? existing : new DetailWorker()
  try {
    const bitmap = await worker.enhance(source, effort, false)
    const scale = Math.max(
      1,
      Math.min(
        detailEfforts[effort].scale,
        4096 / Math.max(source.width, source.height),
      ),
    )
    const output = surface(source.width * scale, source.height * scale)
    const ctx = output.getContext('2d')!
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(source, 0, 0, output.width, output.height)
    ctx.globalAlpha = detailEfforts[effort].strength
    ctx.drawImage(bitmap, 0, 0, output.width, output.height)
    bitmap.close()
    return output
  } finally {
    if (worker !== existing) worker.close()
  }
}
export async function cleanWindow(source: HTMLCanvasElement, strength: number) {
  if (typeof OffscreenCanvas === 'undefined') {
    const canvas = surface(source.width, source.height),
      ctx = canvas.getContext('2d')!
    ctx.drawImage(source, 0, 0)
    const { restoreGlass } = await import('./window-clean')
    ctx.putImageData(
      restoreGlass(
        ctx.getImageData(0, 0, canvas.width, canvas.height),
        strength,
      ),
      0,
      0,
    )
    return canvas
  }
  const worker = new Worker(new URL('./window.worker.ts', import.meta.url), {
    type: 'module',
  })
  try {
    const image = await createImageBitmap(source)
    const result = await new Promise<ImageBitmap>((resolve, reject) => {
      worker.onerror = (e) => reject(Error(e.message))
      worker.onmessage = ({ data }) =>
        data.error ? reject(Error(data.error)) : resolve(data.output)
      worker.postMessage({ image, strength }, [image])
    })
    const out = surface(result.width, result.height)
    out.getContext('2d')!.drawImage(result, 0, 0)
    result.close()
    return out
  } finally {
    worker.terminate()
  }
}
