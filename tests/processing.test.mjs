import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { build } from 'esbuild'
import { createServer } from 'node:http'
import { readFile, readdir } from 'node:fs/promises'
import { chromium } from '@playwright/test'
let browser, server, page
before(async () => {
  const modules = [
    'motion-estimate',
    'capture-tools',
    'compose-track',
    'timed-webm',
    'portrait-light',
    'window-clean',
    'night-align',
    'flow',
    'exposure',
    'core',
    'project',
    'timeline-render',
    'layers',
    'vault',
    'frame-reader',
    'assistant',
    'store',
    'packs',
  ]
  const bundled = await build({
    stdin: {
      contents: modules
        .map(
          (m, i) =>
            'import * as m' +
            i +
            ' from "./' +
            m +
            '";window["' +
            m +
            '"]=m' +
            i,
        )
        .join('\n'),
      resolveDir: process.cwd() + '/web/src',
    },
    bundle: true,
    write: false,
    format: 'iife',
    platform: 'browser',
    target: 'es2022',
  })
  server = createServer(async (req, res) => {
    if (req.url === '/h.js') {
      res.setHeader('Content-Type', 'text/javascript')
      res.end(bundled.outputFiles[0].text)
    } else if (req.url.startsWith('/assets/')) {
      res.setHeader('Content-Type', 'text/javascript')
      res.end(await readFile('docs' + req.url))
    } else {
      res.setHeader('Content-Type', 'text/html')
      res.end(
        '<!doctype html><dialog id="sheet"><header><h2></h2><button id="close"></button></header><div id="sheetBody"></div></dialog><div id="toast"></div><script src="/h.js"></script>',
      )
    }
  })
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok))
  browser = await chromium.launch({ args: ['--no-sandbox'] })
  page = await browser.newPage()
  page.on('pageerror', (e) => console.error(e.message))
  await page.goto('http://127.0.0.1:' + server.address().port)
  await page.waitForFunction(() => !!window.core)
})
after(async () => {
  await browser?.close()
  server?.close()
})
test('source timestamps, physical exposure units, ISO guidance and settings recovery', async () => {
  const result = await page.evaluate(() => {
    const t = new exposure.Timing()
    for (let i = 0; i < 121; i++) t.add(i / 120, i, (i * 1000) / 120)
    t.add(1, 120, 1001)
    const p = structuredClone(core.defaults)
    p.mode = 'Video'
    p.angle = 180
    const r = {
      label: '',
      flow: 0,
      movement: 0,
      metered: 118,
      lighting: 118,
      clipped: 0,
    }
    const rec = exposure.decide(p, r, { iso: 100, exposureTime: 100 }, 60),
      missing = exposure.decide(p, r, {}, 60)
    localStorage.clear()
    localStorage.setItem('lumora.studio', JSON.stringify({ ...p, zoom: 2 }))
    const legacy = core.load()
    core.persist(legacy, true)
    legacy.zoom = 4
    core.persist(legacy, true)
    localStorage.setItem('lumora.settings', 'broken')
    return {
      timing: t.metrics,
      rec,
      missing: missing.iso,
      legacy: core.load().zoom,
    }
  })
  assert.equal(result.timing.source, 120)
  assert.equal(result.timing.repeatedTimestamps, 1)
  assert.equal(result.rec.seconds, 1 / 120)
  assert.equal(Math.round(result.rec.iso), 120)
  assert.equal(result.missing, undefined)
  assert.equal(result.legacy, 2)
})
test('motion compensation, scene-cut holds, keyframe timing and photo composites', async (t) => {
  const report = await page.evaluate(() => {
    const w = 96,
      h = 64,
      data = Array.from({ length: 2 }, (_, j) =>
        Uint8ClampedArray.from({ length: w * h * 4 }, (_, i) => {
          if (i % 4 === 3) return 255
          const x = (Math.floor(i / 4) % w) - j * 4,
            y = Math.floor(i / (4 * w))
          return (x * 17 + y * 31 + ((x * y) % 23) * 13) & 255
        }),
      )
    const planes = data.map(flow.luma),
      start = performance.now(),
      pair = flow.motionPair(...planes, w, h),
      out = new Uint8ClampedArray(data[0].length)
    const mode = flow.synthesize(...data, w, h, pair, 0.5, out)
    const cut = flow.motionPair(
      new Uint8Array(w * h),
      new Uint8Array(w * h).fill(255),
      w,
      h,
    )
    const c = project.clip('Video', 'frame', 1, 10)
    project.addKey(c, 'speed', 0, 1)
    project.addKey(c, 'speed', 2, 3)
    const canvas = core.surface(10, 10)
    layers.composite(
      canvas,
      [
        {
          kind: 'Color',
          color: '#ff0000',
          alpha: 1,
          angle: 0,
          x: 0.5,
          y: 0.5,
          size: 1,
          blend: 'source-over',
        },
      ],
      {},
      [],
      new Map(),
    )
    return {
      mode,
      cut: cut.cut,
      changed: out.filter((v, i) => v !== data[0][i]).length,
      time: project.sourceTime(c, 2),
      pixel: [...canvas.getContext('2d').getImageData(2, 2, 1, 1).data],
      ms: performance.now() - start,
    }
  })
  assert.ok(report.changed > 200)
  assert.equal(report.cut, true)
  assert.equal(report.time, 4)
  assert.deepEqual(report.pixel, [255, 0, 0, 255])
  t.diagnostic(JSON.stringify(report))
})
test('multi-track export, real timestamps, decoded generated frames and durable projects', async (t) => {
  const result = await page.evaluate(async () => {
    const p = project.fresh(core.defaults, 'timing check')
    Object.assign(p, {
      width: 96,
      height: 64,
      fps: 12,
      motionFPS: 60,
      bitrate: 1,
      audio: false,
      codec: 'vp8',
    })
    const bg = project.clip('Color', 'background', -1, 0.5),
      top = project.clip('Text', 'moving', -1, 0.5)
    bg.color = '#304050'
    top.track = 1
    top.text = 'A'
    project.addKey(top, 'x', 0, 0.3)
    project.addKey(top, 'x', 0.5, 0.7)
    p.clips = [bg, top]
    await project.saveProject(p)
    await project.version(p)
    const id = await window['timeline-render'].renderMovie(
      p,
      new Map(),
      64,
      async () => {},
      'test-1',
    )
    const assets = await project.mediaList(),
      source = assets.get(id),
      q = project.fresh(core.defaults, 'slow')
    Object.assign(q, {
      width: 96,
      height: 64,
      fps: 24,
      motionFPS: 120,
      bitrate: 1,
      audio: false,
      codec: 'vp8',
    })
    const clip = project.clip('Video', 'source', id, 0.5)
    clip.value.speed = 0.5
    clip.length = 1
    q.clips = [clip]
    const next = await window['timeline-render'].renderMovie(
      q,
      assets,
      64,
      async () => {},
      'test-2',
    )
    const item = (await project.mediaList()).get(next)
    const reader = new window['frame-reader'].Reader(item.blob)
    await reader.open(96)
    const rate = reader.fps,
      duration = reader.duration
    await reader.close()
    return {
      projectId: p.id,
      rate,
      duration,
      meta: item.meta,
      bytes: item.blob.size,
    }
  })
  assert.equal(result.rate, 24)
  assert.ok(Math.abs(result.duration - 1) < 0.02)
  assert.ok(result.meta.compositionFrames.generated > 0)
  await page.reload()
  assert.equal(
    await page.evaluate(
      async (id) => (await vault.read('projects', id)).name,
      result.projectId,
    ),
    'timing check',
  )
  t.diagnostic(JSON.stringify(result))
})
test(
  'offline trained RDN inference reconstructs an image using verified weights',
  { skip: !process.env.LUMORA_MODEL_FIXTURES },
  async (t) => {
    const dir = process.env.LUMORA_MODEL_FIXTURES
    await page.route('https://cdn.jsdelivr.net/**', async (route) => {
      const name = route.request().url().split('/').at(-1)
      await route.fulfill({
        body: await readFile(
          dir + '/' + (name === 'tf.min.js' ? name : 'package/models/' + name),
        ),
        headers: { 'access-control-allow-origin': '*' },
      })
    })
    const path = (await readdir('docs/assets')).find((x) =>
      x.startsWith('sr.worker-'),
    )
    const r = await page.evaluate(async (path) => {
      await packs.installPack(() => {})
      const canvas = core.surface(24, 16)
      const ctx = canvas.getContext('2d')
      ctx.fillStyle = '#777'
      ctx.fillRect(0, 0, 24, 16)
      ctx.fillStyle = '#bff'
      ctx.fillRect(0, 0, 12, 8)
      const blob = await core.blobOf(canvas)
      const w = new Worker('/assets/' + path)
      try {
        return await new Promise((ok, no) => {
          w.onerror = (e) => no(Error(e.message))
          w.onmessage = async ({ data: m }) => {
            if (m.error) no(Error(m.error))
            if (m.blob) {
              const im = await createImageBitmap(m.blob)
              ok({
                w: im.width,
                h: im.height,
                backend: m.backend,
                ms: m.ms,
                size: m.blob.size,
              })
              im.close()
            }
          }
          w.postMessage({
            blob,
            w: 48,
            h: 32,
            budget: 80e6,
            strength: 1,
            pack: packs.packName,
            urls: packs.srAssets.map((a) => a.url),
          })
        })
      } finally {
        w.terminate()
      }
    }, path)
    assert.equal(r.w, 48)
    assert.equal(r.h, 32)
    assert.ok(r.size > 100)
    t.diagnostic(JSON.stringify(r))
  },
)
test('stereo audio edits preserve source timing through a muxed WebM export', async (t) => {
  const result = await page.evaluate(async () => {
    const sr = 48000,
      frames = 12000,
      bytes = new ArrayBuffer(44 + frames * 2),
      v = new DataView(bytes)
    const txt = (offset, s) =>
      [...s].forEach((c, i) => v.setUint8(offset + i, c.charCodeAt(0)))
    txt(0, 'RIFF')
    v.setUint32(4, bytes.byteLength - 8, true)
    txt(8, 'WAVEfmt ')
    v.setUint32(16, 16, true)
    v.setUint16(20, 1, true)
    v.setUint16(22, 1, true)
    v.setUint32(24, sr, true)
    v.setUint32(28, sr * 2, true)
    v.setUint16(32, 2, true)
    v.setUint16(34, 16, true)
    txt(36, 'data')
    v.setUint32(40, frames * 2, true)
    for (let i = 0; i < frames; i++)
      v.setInt16(
        44 + i * 2,
        i >= 2400 && i < 4800 ? Math.round(18000 * Math.sin(i * 0.14)) : 0,
        true,
      )
    const blob = new Blob([bytes], { type: 'audio/wav' }),
      id = await store.put({ blob, name: 'pulse', date: Date.now() }),
      p = project.fresh(core.defaults)
    Object.assign(p, {
      width: 96,
      height: 64,
      fps: 24,
      codec: 'vp8',
      bitrate: 1,
    })
    const c = project.clip('Audio', 'pulse', id, 0.25)
    c.start = 0.1
    p.clips = [c]
    const assets = await project.mediaList(),
      outId = await window['timeline-render'].renderMovie(
        p,
        assets,
        80,
        async () => {},
        'audio-check',
      ),
      result = (await project.mediaList()).get(outId),
      ac = new AudioContext()
    try {
      const decoded = await ac.decodeAudioData(await result.blob.arrayBuffer()),
        samples = decoded.getChannelData(0)
      return {
        first: samples.findIndex((x) => Math.abs(x) > 0.1) / decoded.sampleRate,
        seconds: decoded.duration,
        channels: decoded.numberOfChannels,
      }
    } finally {
      await ac.close()
    }
  })
  assert.equal(result.channels, 2)
  assert.ok(Math.abs(result.first - 0.15) < 0.015)
  t.diagnostic(JSON.stringify(result))
})
test('live motion worker encodes a playable derivative with generated intermediate timestamps', async (t) => {
  const path = (await readdir('docs/assets')).find((x) =>
    x.startsWith('live.worker-'),
  )
  const result = await page.evaluate(async (path) => {
    const worker = new Worker('/assets/' + path)
    async function request(data, transfer = []) {
      return new Promise((ok, no) => {
        worker.onerror = (e) => no(Error(e.message))
        worker.onmessage = (e) =>
          e.data.error ? no(Error(e.data.error)) : ok(e.data)
        worker.postMessage(data, transfer)
      })
    }
    try {
      await request({
        kind: 'start',
        width: 96,
        height: 64,
        fps: 120,
        bitrate: 1,
        budget: 20e6,
      })
      const c = core.surface(96, 64),
        ctx = c.getContext('2d')
      for (let i = 0; i < 5; i++) {
        ctx.fillStyle = '#26313c'
        ctx.fillRect(0, 0, 96, 64)
        ctx.fillStyle = 'white'
        ctx.fillRect(20 + i * 2, 20, 16, 16)
        const image = await createImageBitmap(c)
        await request({ kind: 'frame', time: i / 24, image, bitrate: 1 }, [
          image,
        ])
      }
      const done = await request({ kind: 'end' }),
        reader = new window['frame-reader'].Reader(
          new Blob([done.buffer], { type: done.mime }),
        )
      await reader.open(96)
      try {
        return {
          frames: done.frames,
          generated: done.generated,
          duration: reader.duration,
          rate: reader.fps,
        }
      } finally {
        await reader.close()
      }
    } finally {
      worker.terminate()
    }
  }, path)
  assert.ok(result.generated > 0)
  assert.ok(result.frames > 5)
  assert.ok(Math.abs(result.duration - 5 / 24) < 0.015)
  t.diagnostic(JSON.stringify(result))
})
test('compose abstains on blank frames, honors a tapped person and allocates scopes on demand', async () => {
  const path = (await readdir('docs/assets')).find((x) =>
    x.startsWith('analyze.worker-'),
  )
  const out = await page.evaluate(async (path) => {
    const worker = new Worker('/assets/' + path)
    const w = 96,
      h = 72,
      pixels = new Uint8ClampedArray(w * h * 4).fill(70)
    const ask = (o) =>
      new Promise((ok, no) => {
        worker.onmessage = (e) => ok(e.data)
        worker.onerror = (e) => no(Error(e.message))
        worker.postMessage({
          generation: 1,
          detectedAt: 1,
          w,
          h,
          pixels,
          objects: [],
          monitors: ['Off'],
          priority: 'Compose',
          meter: 'Multi-zone',
          zoom: 1,
          ...o,
        })
      })
    try {
      const blank = await ask({})
      const objects = [
        { label: 'car', x: 0.74, y: 0.5, area: 0.4, confidence: 0.9 },
        { label: 'person', x: 0.21, y: 0.52, area: 0.12, confidence: 0.85 },
      ]
      const auto = await ask({ objects }),
        tap = await ask({
          objects,
          point: { x: 0.2, y: 0.51 },
          monitors: ['Waveform'],
        })
      return {
        blank: blank.hasSubject,
        allocated:
          blank.wave.byteLength +
          blank.parade.byteLength +
          blank.vectors.byteLength +
          blank.overlay.byteLength,
        auto: auto.label,
        tap: tap.label,
        x: tap.center.x,
        wave: tap.wave.byteLength,
      }
    } finally {
      worker.terminate()
    }
  }, path)
  assert.equal(out.blank, false)
  assert.equal(out.allocated, 0)
  assert.equal(out.auto, 'car')
  assert.equal(out.tap, 'person')
  assert.ok(Math.abs(out.x - 0.21) < 0.04)
  assert.equal(out.wave, 128 * 64 * 4)
})
test('stabilization estimates background translation independently of a moving subject', async () => {
  const result = await page.evaluate(() => {
    const w = 80,
      h = 48,
      cols = 10,
      rows = 6
    const field = {
      w,
      h,
      cols,
      rows,
      dx: new Float32Array(cols * rows).fill(2),
      dy: new Float32Array(cols * rows).fill(-1),
      error: new Float32Array(cols * rows).fill(5),
    }
    for (let j = 1; j < 5; j++)
      for (let i = 2; i < 8; i++) {
        field.dx[j * cols + i] = -7
        field.dy[j * cols + i] = 5
      }
    const subject = { x: 0.5, y: 0.5, width: 0.52, height: 0.59 }
    return window['motion-estimate'].cameraMotion(field, subject)
  })
  assert.equal(result.x, 2 / 80)
  assert.equal(result.y, -1 / 48)
})
test('Night alignment recovers translation and rotation while rejecting unrelated frames', async () => {
  const r = await page.evaluate(() => {
    const { alignNight, nightPlan } = window['night-align'],
      w = 224,
      h = 150
    const image = (fn) =>
      Uint8Array.from({ length: w * h }, (_, i) => {
        const x = (i % w) - w / 2,
          y = Math.floor(i / w) - h / 2
        return fn(x, y)
      })
    const scene = (x, y) =>
      75 +
      20 * Math.sin(0.37 * x + 0.14 * y) +
      18 * Math.cos(0.29 * y - 0.12 * x) +
      12 * Math.sin(0.08 * x + 0.06 * y) * Math.sin(0.22 * x - 0.33 * y)
    const a = image(scene),
      angle = 0.023,
      c = Math.cos(angle),
      s = Math.sin(angle),
      b = image((x, y) =>
        scene(c * (x - 6) + s * (y + 4), -s * (x - 6) + c * (y + 4)),
      )
    return {
      fit: alignNight(a, b, w, h, 15, 1.4),
      cut: alignNight(
        a,
        image(() => 154),
        w,
        h,
        15,
        1.4,
      ),
      short: nightPlan(3, 0),
      long: nightPlan(300, 0),
    }
  })
  assert.ok(Math.abs(r.fit.x - 6) < 1)
  assert.ok(Math.abs(r.fit.y + 4) < 1)
  assert.ok(Math.abs(r.fit.rotation - 0.023) < 0.012)
  assert.equal(r.cut, undefined)
  assert.ok(
    r.long.count > r.short.count &&
      r.long.radius > r.short.radius &&
      r.long.tolerance < r.short.tolerance,
  )
})
test('suggested crop maps to the same region and window correction reduces neutral veil', async () => {
  const r = await page.evaluate(() => {
    const tools = window['capture-tools'],
      suggestion = tools.suggestedFrames(0.78, 0.23, 0.18, 0.21, 1)[0]
    const inFrame = core.crop(1600, 900, 0.75, 1, 0.5, 0.5),
      mapped = tools.applyCrop(1600, 900, 0.75, 1, 0.5, 0.5, 1, suggestion)
    const after = core.crop(1600, 900, 0.75, mapped.zoom, mapped.x, mapped.y)
    const canvas = core.surface(96, 72),
      ctx = canvas.getContext('2d')
    ctx.fillStyle = 'rgb(80,80,80)'
    ctx.fillRect(0, 0, 96, 72)
    ctx.fillStyle = 'rgb(230,225,222)'
    ctx.fillRect(24, 20, 24, 20)
    const pixels = window['window-clean'].restoreGlass(
      ctx.getImageData(0, 0, 96, 72),
      0.85,
    ).data
    return {
      x: after.x - inFrame.x - inFrame.w * suggestion.left,
      y: after.y - inFrame.y - inFrame.h * suggestion.top,
      shadow: pixels[0],
      glare: pixels[(26 * 96 + 30) * 4],
    }
  })
  assert.ok(Math.abs(r.x) < 0.0001 && Math.abs(r.y) < 0.0001)
  assert.ok(r.shadow < 80 && r.glare < 230 && r.glare > 100)
})
test('portrait subject target and lighting use the segmentation mask and preserve transparency', async () => {
  const r = await page.evaluate(() => {
    const portrait = window['portrait-light'],
      mask = core.surface(200, 200),
      mc = mask.getContext('2d')
    mc.fillStyle = 'white'
    mc.fillRect(108, 30, 56, 130)
    const target = portrait.maskTarget(mask),
      fg = core.surface(200, 200),
      g = fg.getContext('2d')
    g.fillStyle = '#202020'
    g.fillRect(108, 30, 56, 130)
    portrait.lightPortrait(fg, target, 'Softbox', 1, 0.4)
    return {
      x: target.x,
      y: target.y,
      lit: g.getImageData(135, 63, 1, 1).data[0],
      alpha: g.getImageData(36, 60, 1, 1).data[3],
    }
  })
  assert.ok(r.x > 0.6 && r.x < 0.74 && r.y < 0.36)
  assert.ok(r.lit > 32)
  assert.equal(r.alpha, 0)
})
test('timed WebM fallback exports actual 24 fps playback at consecutive timestamps', async () => {
  const result = await page.evaluate(async () => {
    const canvas = core.surface(96, 64),
      ctx = canvas.getContext('2d')
    const clip = await window['timed-webm'].timedWebm(canvas, 500000, 24)
    for (let i = 0; i < 12; i++) {
      ctx.fillStyle = i % 2 ? '#a0233a' : '#168794'
      ctx.fillRect(0, 0, 96, 64)
      await clip.add(i)
    }
    const blob = await clip.finish()
    const reader = new window['frame-reader'].Reader(blob)
    try {
      await reader.open(96)
      return { fps: reader.fps, duration: reader.duration, type: blob.type }
    } finally {
      await reader.close()
    }
  })
  assert.equal(result.fps, 24)
  assert.equal(result.type, 'video/webm')
  assert.ok(Math.abs(result.duration - 0.5) < 0.01)
})
test('fast Compose tracking follows camera translation and holds a chosen thirds position', async () => {
  const r = await page.evaluate(() => {
    const { trackPoint, aimAxis } = window['compose-track'],
      w = 96,
      h = 72
    const value = (x, y) =>
      Math.round(
        128 +
          41 * Math.sin(x * 0.52 + y * 0.27) +
          39 * Math.cos(y * 0.41 - x * 0.24),
      )
    const image = (dx, dy) =>
      Uint8Array.from({ length: w * h }, (_, i) =>
        value((i % w) - dx, Math.floor(i / w) - dy),
      )
    return {
      tracked: trackPoint(image(0, 0), image(5, -3), w, h, 40 / 95, 37 / 71),
      left: aimAxis(0.57, 1 / 3),
      right: aimAxis(0.44, 2 / 3),
      switch: aimAxis(0.68, 1 / 3),
      empty: trackPoint(
        new Uint8Array(w * h),
        new Uint8Array(w * h),
        w,
        h,
        0.5,
        0.5,
      ),
    }
  })
  assert.ok(Math.abs(r.tracked.x - 45 / 95) < 0.011)
  assert.ok(Math.abs(r.tracked.y - 34 / 71) < 0.015)
  assert.equal(r.left, 1 / 3)
  assert.equal(r.right, 2 / 3)
  assert.equal(r.switch, 2 / 3)
  assert.equal(r.empty, undefined)
})
