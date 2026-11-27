import { surface } from './core'
type K = 'objects' | 'portrait'
type Runtime = typeof import('./inference')
let status = '',
  listener: ((s: string) => void) | undefined
const loaded = new Set<K>()
let worker: Worker | undefined,
  local: Runtime | undefined,
  id = 0,
  epoch = 0
const pending = new Map<
  number,
  { ok: (v: any) => void; no: (e: Error) => void }
>()
export const backend = () =>
  (worker ? 'Vision worker' : 'Vision main thread') + ' · ' + status
function send(kind: K, image?: ImageBitmap, classify = true) {
  return new Promise<any>((ok, no) => {
    const n = ++id
    pending.set(n, { ok, no })
    worker!.postMessage({ id: n, kind, image, classify }, image ? [image] : [])
  })
}
export async function models(
  kind: K,
  progress?: (s: string) => void,
  fallback = true,
) {
  const generation = epoch
  listener = progress
  if (
    !local &&
    typeof OffscreenCanvas !== 'undefined' &&
    typeof createImageBitmap === 'function'
  ) {
    try {
      if (!worker) {
        worker = new Worker(new URL('./vision.worker.ts', import.meta.url))
        worker.onmessage = ({ data }) => {
          if (data.progress) {
            listener?.(data.progress)
            return
          }
          const call = pending.get(data.id)
          pending.delete(data.id)
          if (data.error) call?.no(Error(data.error))
          else call?.ok(data.result)
        }
        worker.onerror = (e) => {
          for (const p of pending.values()) p.no(Error(e.message))
          pending.clear()
        }
      }
      status = await send(kind)
      loaded.add(kind)
      return
    } catch {
      if (generation !== epoch)
        throw new DOMException('Vision paused', 'AbortError')
      worker?.terminate()
      worker = undefined
      if (!fallback)
        throw Error(
          'Vision worker unavailable. Live guidance uses pixel analysis.',
        )
    }
  }
  if (generation !== epoch)
    throw new DOMException('Vision paused', 'AbortError')
  if (!fallback)
    throw Error('Live guidance uses pixel analysis on this browser')
  local = await import('./inference')
  loaded.add(kind)
  for (const k of loaded) status = await local.models(k, progress)
}
export async function detect(
  c: HTMLCanvasElement,
  classify = true,
): Promise<{ objects: ReturnType<Runtime['detect']>; scene: string }> {
  return worker
    ? send('objects', await createImageBitmap(c), classify)
    : { objects: local!.detect(c), scene: classify ? local!.classify(c) : '' }
}
export async function mask(c: HTMLCanvasElement) {
  const m: ReturnType<Runtime['mask']> = worker
    ? await send('portrait', await createImageBitmap(c))
    : local!.mask(c)
  const out = surface(m.width, m.height),
    ctx = out.getContext('2d')!,
    im = ctx.createImageData(m.width, m.height)
  for (let i = 0; i < m.alpha.length; i++) im.data[i * 4 + 3] = m.alpha[i]
  ctx.putImageData(im, 0, 0)
  return out
}

export function dispose() {
  epoch++
  for (const call of pending.values()) call.no(Error('Vision analysis stopped'))
  pending.clear()
  worker?.terminate()
  worker = undefined
  local?.dispose()
  local = undefined
  loaded.clear()
}
