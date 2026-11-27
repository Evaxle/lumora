import { panel, el, button, say } from './ui'
const base = 'https://cdn.jsdelivr.net/npm/'
export const srAssets = [
  {
    url: base + '@tensorflow/tfjs@4.11.0/dist/tf.min.js',
    bytes: 1464064,
    sha: '10473436a3c630d59d02444e7d65ff8a03e0821a3372c7a5ccbc491f61e3a77d',
  },
  {
    url: base + '@upscalerjs/default-model@1.0.0/models/model.json',
    bytes: 12336,
    sha: '8efb488c2caed0196a6163e3f06798f9245e92623ffd50654a26c372e09150ea',
  },
  {
    url: base + '@upscalerjs/default-model@1.0.0/models/group1-shard1of1.bin',
    bytes: 888300,
    sha: '5cb464ae4d390ce0a771afd5feaf60fbfcdb18ab48a56db98cdf6b88202369de',
  },
]
export const packName = 'lumora-sr-rdn-1.0.0'
export async function packInstalled() {
  const c = await caches.open(packName)
  return (await Promise.all(srAssets.map((a) => c.match(a.url)))).every(Boolean)
}
export async function installPack(
  update: (s: string) => void,
  signal?: AbortSignal,
) {
  const c = await caches.open(packName)
  let total = 0
  for (const a of srAssets) {
    if (!(await c.match(a.url))) {
      const r = await fetch(a.url, { signal, credentials: 'omit' })
      if (!r.ok) throw Error('Model asset unavailable')
      const data = await r.arrayBuffer(),
        digest = Array.from(
          new Uint8Array(await crypto.subtle.digest('SHA-256', data)),
          (v) => v.toString(16).padStart(2, '0'),
        ).join('')
      if (data.byteLength !== a.bytes || digest !== a.sha)
        throw Error('Model pack integrity check failed')
      await c.put(a.url, new Response(data))
    }
    total += a.bytes
    update('Verified ' + (total / 1e6).toFixed(2) + ' / 2.36 MB')
  }
}
export async function packs() {
  const b = panel('Local model packs')
  b.append(
    el('h3', 'Photo Enhance'),
    el(
      'p',
      'UpscalerJS RDN 2× · DIV2K · MIT weights. TensorFlow.js 4.11 and weights total 2,364,700 bytes. The worker benchmarks available compute backends.',
    ),
  )
  const state = el(
    'small',
    (await packInstalled())
      ? 'Installed · available offline'
      : 'Available to download',
  )
  b.append(state)
  let abort: AbortController | undefined
  b.append(
    button('Install / repair', async () => {
      abort = new AbortController()
      await installPack((s) => (state.textContent = s), abort.signal)
      state.textContent = 'Installed · available offline'
    }),
    button('Cancel download', () => abort?.abort()),
    button('Remove Photo Enhance', async () => {
      await caches.delete(packName)
      state.textContent = 'Removed'
    }),
    el('h3', 'Composition and portrait'),
    el(
      'p',
      'EfficientDet, EfficientNet and selfie segmentation are downloaded when enabled in Camera settings.',
    ),
  )
  const vision = await caches.open('lumora-vision-0.10.32')
  let used = 0
  for (const req of await vision.keys()) {
    const hit = await vision.match(req)
    if (hit) used += (await hit.blob()).size
  }
  b.append(
    el('small', 'Cached vision assets · ' + (used / 1e6).toFixed(2) + ' MB'),
    button('Remove cached vision assets', async () => {
      await caches.delete('lumora-vision-0.10.32')
      say('Cached vision assets removed. Reload to unload active models.')
    }),
  )
}
