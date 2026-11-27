import { panel, el, select, entry, button, range } from './ui'
import { put, type Item } from './store'
import { filename, surface, persist, type Prefs } from './core'
import { srAssets, packName, packInstalled, packs } from './packs'
import { enqueue, queuePanel } from './jobs'
import { fresh } from './project'
export interface PhotoTask {
  asset: number
  w: number
  h: number
  strength: number
  name: string
}
export async function enhancePanel(item: Item, p: Prefs) {
  const b = panel('Photo enhancement')
  const img = await createImageBitmap(item.blob),
    iw = img.width,
    ih = img.height
  img.close()
  let scale = p.upscale,
    w = Math.round(iw * scale),
    h = Math.round(ih * scale),
    name = 'Natural Detail',
    strength = 0.65
  const info = el('p')
  const describe = () =>
    (info.textContent =
      iw +
      ' × ' +
      ih +
      ' source → ' +
      w +
      ' × ' +
      h +
      ' enhanced · ' +
      ((w * h) / 1e6).toFixed(1) +
      ' MP')
  b.append(info)
  describe()
  select(
    b,
    'Output scale',
    ['1', '1.5', '2', '3', '4', '6', '8'],
    String(scale),
    (v) => {
      scale = +v
      p.upscale = scale
      persist(p)
      w = Math.round(iw * scale)
      h = Math.round(ih * scale)
      describe()
    },
  )
  select(
    b,
    'Megapixel target',
    ['', '12', '24', '48', '64', '100', '200'],
    '',
    (v) => {
      if (v) {
        scale = Math.sqrt((+v * 1e6) / (iw * ih))
        w = Math.round(iw * scale)
        h = Math.round(ih * scale)
        describe()
      }
    },
  )
  entry(
    b,
    'Custom width',
    String(w),
    (v) => {
      w = Math.max(1, Math.round(+v || iw))
      h = Math.round((w * ih) / iw)
      describe()
    },
    'number',
  )
  entry(
    b,
    'Custom height',
    String(h),
    (v) => {
      h = Math.max(1, Math.round(+v || ih))
      w = Math.round((h * iw) / ih)
      describe()
    },
    'number',
  )
  const strengths: Record<string, number> = {
    'Natural Detail': 0.65,
    'Fine Detail': 0.85,
    Portrait: 0.45,
    'Low Light': 0.5,
    'Text and Documents': 0.35,
    'Maximum Reconstruction': 1,
  }
  const slider = range(
    b,
    'Reconstruction mix',
    strength,
    0,
    1,
    0.01,
    (v) => (strength = v),
  )
  select(b, 'Enhancement profile', Object.keys(strengths), name, (v) => {
    name = v
    strength = strengths[v]
    slider.value = String(strength)
    slider.dispatchEvent(new Event('input'))
  })
  b.append(
    el(
      'p',
      'The trained model reconstructs at 2×. Other dimensions resample that result. Original media stays in Gallery.',
    ),
  )
  if (!(await packInstalled()))
    b.append(button('Install Photo Enhance pack', packs))
  b.append(
    button('Queue enhanced copy', async () => {
      if (!(await packInstalled())) throw Error('Install Photo Enhance first')
      if (w * h * 12 + iw * ih * 4 + 32e6 > p.renderBudget * 1048576)
        throw Error('Choose fewer pixels or increase the processing budget')
      const project = fresh(p, item.name + ' enhancement')
      project.width = w
      project.height = h
      await enqueue(project, { asset: item.id!, w, h, strength, name })
      await queuePanel()
    }),
  )
}
export async function enhance(
  task: PhotoTask,
  item: Item,
  budget: number,
  checkpoint: (n: number, t: number) => Promise<void>,
  job: string,
) {
  if (!(await packInstalled())) throw Error('Photo Enhance is not installed')
  let blob = item.blob
  if (item.edit) {
    const { edited } = await import('./editor')
    blob = await edited(item, 'image/png', 1)
  }
  const worker = new Worker(new URL('./sr.worker.ts', import.meta.url))
  try {
    const result = await new Promise<any>((ok, no) => {
      worker.onerror = (e) => no(Error(e.message))
      worker.onmessage = async ({ data: m }) => {
        if (m.error) {
          no(Error(m.error))
          return
        }
        if (m.blob) {
          ok(m)
          return
        }
        worker.postMessage({ kind: 'pause' })
        try {
          await checkpoint(m.done, m.total)
          worker.postMessage({ kind: 'resume' })
        } catch (e) {
          no(e)
        }
      }
      worker.postMessage({
        blob,
        pack: packName,
        urls: srAssets.map((a) => a.url),
        budget: budget * 1048576,
        ...task,
      })
    })
    const img = await createImageBitmap(result.blob),
      thumb = surface(180, (180 * img.height) / img.width)
    thumb.getContext('2d')!.drawImage(img, 0, 0, thumb.width, thumb.height)
    img.close()
    const { blobOf } = await import('./core')
    return await put({
      name: filename(result.blob, 'Lumora-enhanced'),
      date: Date.now(),
      blob: result.blob,
      thumb: await blobOf(thumb),
      meta: {
        jobId: job,
        derivedFrom: item.id,
        enhanced: true,
        width: task.w,
        height: task.h,
        sourceWidth: result.sourceWidth,
        sourceHeight: result.sourceHeight,
        model: 'UpscalerJS RDN 2× v1.0.0',
        backend: result.backend,
        ms: result.ms,
      },
    })
  } finally {
    worker.terminate()
  }
}
