let paused = false,
  cancelled = false
const sleep = (ms: number) => new Promise((ok) => setTimeout(ok, ms))
let cachedModel: any,
  cachedBackend = ''
async function prepare(m: any) {
  const cache = await caches.open(m.pack),
    parts = await Promise.all(
      m.urls.map(async (u: string) => {
        const r = await cache.match(u)
        if (!r) throw Error('Install Photo Enhance in Mine first')
        return r.arrayBuffer()
      }),
    )
  const url = URL.createObjectURL(
    new Blob([parts[0]], { type: 'application/javascript' }),
  )
  try {
    ;(self as any).importScripts(url)
  } finally {
    URL.revokeObjectURL(url)
  }
  const tf = (self as any).tf,
    json = JSON.parse(new TextDecoder().decode(parts[1])),
    weights = json.weightsManifest.flatMap((x: any) => x.weights)
  let model: any,
    backend = '',
    ms = Infinity
  for (const name of ['webgl', 'cpu']) {
    let test: any, net: any, pred: any
    try {
      if (!(await tf.setBackend(name))) continue
      await tf.ready()
      net = await tf.loadLayersModel(
        tf.io.fromMemory({
          modelTopology: json.modelTopology,
          weightSpecs: weights,
          weightData: parts[2],
        }),
      )
      test = tf.zeros([1, 16, 16, 3])
      pred = net.predict(test)
      await pred.data()
      pred.dispose()
      const start = performance.now()
      pred = net.predict(test)
      await pred.data()
      const cost = performance.now() - start
      if (cost < ms) {
        ms = cost
        backend = name
      }
    } catch {
    } finally {
      test?.dispose()
      pred?.dispose()
      net?.dispose()
    }
  }
  if (!backend) throw Error('No working super-resolution backend')
  await tf.setBackend(backend)
  model = await tf.loadLayersModel(
    tf.io.fromMemory({
      modelTopology: json.modelTopology,
      weightSpecs: weights,
      weightData: parts[2],
    }),
  )
  cachedModel = model
  cachedBackend = backend
}
async function processImage(m: any) {
  if (!cachedModel) await prepare(m)
  const tf = (self as any).tf,
    model = cachedModel,
    backend = cachedBackend
  const im =
    m.blob instanceof ImageBitmap ? m.blob : await createImageBitmap(m.blob)
  try {
    const w = m.w,
      h = m.h
    if (w * h * 12 + im.width * im.height * 4 + 32e6 > m.budget)
      throw Error('Enhanced image exceeds the configured memory budget')
    const out = new OffscreenCanvas(w, h),
      ctx = out.getContext('2d')!,
      step = backend === 'cpu' ? 48 : 96,
      halo = 12,
      tile = new OffscreenCanvas(1, 1),
      tc = tile.getContext('2d', { willReadFrequently: true })!,
      predCanvas = new OffscreenCanvas(1, 1),
      pc = predCanvas.getContext('2d')!,
      cols = Math.ceil(im.width / step),
      rows = Math.ceil(im.height / step),
      start = performance.now()
    let done = 0
    ctx.drawImage(im, 0, 0, w, h)
    for (let y = 0; y < im.height; y += step)
      for (let x = 0; x < im.width; x += step) {
        while (paused && !cancelled) await sleep(100)
        if (cancelled) throw Error('Cancelled')
        const left = Math.max(0, x - halo),
          top = Math.max(0, y - halo),
          right = Math.min(im.width, x + step + halo),
          bottom = Math.min(im.height, y + step + halo),
          tw = right - left,
          th = bottom - top
        tile.width = tw
        tile.height = th
        tc.drawImage(im, left, top, tw, th, 0, 0, tw, th)
        const input = tc.getImageData(0, 0, tw, th),
          pred = tf.tidy(() =>
            model
              .predict(tf.browser.fromPixels(input).toFloat().expandDims(0))
              .squeeze()
              .clipByValue(0, 255),
          )
        try {
          const pixels = await pred.data(),
            pw = tw * 2,
            ph = th * 2
          predCanvas.width = pw
          predCanvas.height = ph
          const img = pc.createImageData(pw, ph)
          for (let i = 0, j = 0; i < img.data.length; i += 4, j += 3) {
            img.data[i] = pixels[j]
            img.data[i + 1] = pixels[j + 1]
            img.data[i + 2] = pixels[j + 2]
            img.data[i + 3] = 255
          }
          pc.putImageData(img, 0, 0)
          const dx = Math.round((x * w) / im.width),
            dy = Math.round((y * h) / im.height),
            ex = Math.round((Math.min(x + step, im.width) * w) / im.width),
            ey = Math.round((Math.min(y + step, im.height) * h) / im.height)
          ctx.globalAlpha = m.strength
          ctx.drawImage(
            predCanvas,
            (x - left) * 2,
            (y - top) * 2,
            Math.min(step, im.width - x) * 2,
            Math.min(step, im.height - y) * 2,
            dx,
            dy,
            ex - dx,
            ey - dy,
          )
        } finally {
          pred.dispose()
        }
        self.postMessage({ done: ++done, total: cols * rows, backend })
        await sleep(0)
      }
    if (m.bitmap) {
      const bitmap = out.transferToImageBitmap()
      self.postMessage({ bitmap, backend }, [bitmap] as any)
      return
    }
    const blob = await out.convertToBlob({ type: 'image/png' })
    self.postMessage({
      blob,
      backend,
      ms: performance.now() - start,
      sourceWidth: im.width,
      sourceHeight: im.height,
    })
  } finally {
    im.close()
  }
}
self.onmessage = ({ data: m }) => {
  if (m.kind === 'pause') {
    paused = true
    return
  }
  if (m.kind === 'resume') {
    paused = false
    return
  }
  if (m.kind === 'cancel') {
    cancelled = true
    return
  }
  processImage(m).catch((e) => self.postMessage({ error: e.message }))
}
