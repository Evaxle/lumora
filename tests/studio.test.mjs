import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { resolve, extname } from 'node:path'
import { chromium } from '@playwright/test'
let server,
  browser,
  origin,
  networkDown = false
const types = {
  '.html': 'text/html',
  '.css': 'text/css',
  '.js': 'application/javascript',
  '.png': 'image/png',
  '.webmanifest': 'application/manifest+json',
}
before(async () => {
  server = createServer(async (req, res) => {
    try {
      if (networkDown) {
        res.writeHead(503).end()
        return
      }
      const path = new URL(req.url, 'http://test').pathname
      if (!path.startsWith('/lumora/')) {
        res.writeHead(404).end()
        return
      }
      const file = resolve('docs', path.slice(8) || 'index.html')
      res.setHeader(
        'Content-Type',
        types[extname(file)] || 'application/octet-stream',
      )
      res.end(await readFile(file))
    } catch {
      res.writeHead(404).end()
    }
  })
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok))
  origin = 'http://127.0.0.1:' + server.address().port
  browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH || undefined,
    args: [
      '--no-sandbox',
      '--use-fake-device-for-media-stream',
      '--use-fake-ui-for-media-stream',
      '--use-gl=angle',
      '--use-angle=swiftshader',
      '--enable-unsafe-swiftshader',
    ],
  })
})
after(async () => {
  await browser?.close()
  server?.close()
})
async function open() {
  const context = await browser.newContext({
      permissions: ['camera', 'microphone'],
      viewport: { width: 428, height: 926 },
    }),
    page = await context.newPage(),
    errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.goto(origin + '/lumora/')
  await page.locator('#start').evaluate((b) => b.click())
  await page.waitForFunction(() => !document.getElementById('shutter').disabled)
  return { page, context, errors }
}
async function rows(page) {
  return page.evaluate(
    () =>
      new Promise((resolve) => {
        const r = indexedDB.open('lumora-media')
        r.onsuccess = () => {
          const q = r.result.transaction('media').objectStore('media').getAll()
          q.onsuccess = () =>
            resolve(
              q.result.map(
                ({ meta, blob, edit, thumb, original, deleted }) => ({
                  meta,
                  type: blob.type,
                  size: blob.size,
                  edited: !!edit,
                  thumb: !!thumb,
                  original: !!original,
                  deleted: !!deleted,
                }),
              ),
            )
        }
      }),
  )
}
async function waitRows(page, n) {
  for (let i = 0; i < 80; i++) {
    if ((await rows(page)).length >= n) return
    await page.waitForTimeout(150)
  }
  assert.fail('Timed out waiting for ' + n + ' gallery items')
}
test('reference proportions at 512 × 1090 and accessible compact landscape layout', async () => {
  const { page, context } = await open()
  await page.setViewportSize({ width: 512, height: 1090 })
  await page.waitForTimeout(400)
  const f = await page.locator('#finder').boundingBox(),
    s = await page.locator('#shutter').boundingBox()
  assert.ok(Math.abs(f.width / f.height - 0.75) < 0.002)
  assert.ok(Math.abs(f.x - 15) < 3)
  assert.ok(Math.abs(f.y - 153) < 9)
  assert.ok(Math.abs(f.y + f.height - 794) < 8)
  assert.ok(Math.abs(s.y + s.height / 2 - 938) < 8)
  const baseline = (
    await readFile('tests/fixtures/reference-viewfinder.png')
  ).toString('base64')
  await page.locator('#finder').evaluate((f) => {
    f.dataset.saved = f.style.background
    f.style.background = 'white'
    for (const child of f.children) child.style.visibility = 'hidden'
  })
  const screenshot = (await page.screenshot()).toString('base64')
  const overlap = await page.evaluate(
    async ([reference, snapshot]) => {
      async function pixels(src) {
        const img = new Image()
        img.src = 'data:image/png;base64,' + src
        await img.decode()
        const c = document.createElement('canvas')
        c.width = 128
        c.height = 273
        const ctx = c.getContext('2d')
        ctx.drawImage(img, 0, 0, 128, 273)
        return ctx.getImageData(0, 0, 128, 273).data
      }
      const a = await pixels(reference),
        b = await pixels(snapshot)
      let intersection = 0,
        union = 0
      for (let y = 32; y < 203; y++)
        for (let x = 0; x < 128; x++) {
          const i = (128 * y + x) * 4,
            A = a[i] > 127,
            B = b[i] > 127
          intersection += Number(A && B)
          union += Number(A || B)
        }
      return intersection / union
    },
    [baseline, screenshot],
  )
  assert.ok(overlap > 0.985)
  const t = await page.locator('#toolbar').boundingBox()
  assert.ok(Math.abs(t.y + t.height / 2 - 832) < 9)
  await page.setViewportSize({ width: 926, height: 428 })
  await page.waitForTimeout(350)
  assert.ok((await page.locator('#shutter').boundingBox()).y > 0)
  await context.close()
})
test('capture framed originals, analyze, edit, restore and reopen offline', async () => {
  const { page, context, errors } = await open()
  await page.locator('#framing').click()
  await page.getByRole('button', { name: '1:1', exact: true }).click()
  await page.getByLabel('Keep uncropped original').check()
  await page.locator('#close').click()
  await page.locator('#compose').click()
  await page.waitForFunction(
    () => !document.getElementById('composePositions').hidden,
  )
  await page.locator('#shutter').click()
  await waitRows(page, 1)
  let [photo] = await rows(page)
  assert.equal(photo.meta.width, photo.meta.height)
  assert.ok(photo.size > 1000 && photo.original && photo.thumb)
  await page.locator('#latest').click()
  await page.locator('.photos button').first().click()
  await page.getByRole('button', { name: 'Edit', exact: true }).click()
  await page.getByLabel('Profile', { exact: true }).selectOption('Golden Hour')
  await page.getByRole('button', { name: 'Save adjustments' }).click()
  await page.waitForFunction(() => !document.querySelector('dialog').open)
  assert.ok((await rows(page))[0].edited)
  await page.locator('.photos button').first().click()
  await page.getByRole('button', { name: 'Move to trash' }).click()
  await page
    .getByLabel('Show', { exact: true })
    .selectOption('Recently deleted')
  await page.locator('.photos button').first().click()
  await page.getByRole('button', { name: 'Restore', exact: true }).click()
  assert.ok(!(await rows(page))[0].deleted)
  await page.evaluate(() => navigator.serviceWorker.ready)
  await page.waitForFunction(() => !!navigator.serviceWorker.controller)
  await context.setOffline(true)
  await page.reload()
  await page.locator('#latest').click()
  await page.locator('.photos button').first().waitFor()
  assert.deepEqual(errors, [])
  await context.close()
})
test('record framed video with audio, pause and markers; decode playback', async () => {
  const { page, context, errors } = await open()
  await page.locator('#mode').click()
  await page.getByRole('button', { name: 'Video', exact: true }).click()
  await page.locator('#setup').click()
  await page.getByLabel('Record microphone').check()
  await page.locator('#close').click()
  await page.locator('#shutter').click()
  await page.waitForFunction(() => !document.getElementById('rec').hidden)
  await page.waitForTimeout(1300)
  await page.locator('#mode').click()
  await page.getByRole('button', { name: 'Add clip marker' }).click()
  await page.getByRole('button', { name: 'Pause', exact: true }).click()
  await page.getByRole('button', { name: 'Resume', exact: true }).click()
  await page.getByRole('button', { name: 'Finish recording' }).click()
  await waitRows(page, 1)
  const [clip] = await rows(page)
  assert.ok(clip.type.startsWith('video/'))
  assert.ok(clip.size > 1000)
  assert.equal(clip.meta.clipMarkers.length, 1)
  assert.ok(clip.meta.audio)
  assert.ok(Math.abs(clip.meta.width / clip.meta.height - 9 / 16) < 0.01)
  await page.locator('#latest').click()
  await page.locator('.photos button').first().click()
  await page.waitForFunction(
    () => document.querySelector('.viewer')?.videoWidth > 0,
  )
  assert.deepEqual(errors, [])
  await context.close()
})
test('legacy gallery survives upgrade and denied camera access leaves navigation usable', async () => {
  const ctx = await browser.newContext(),
    page = await ctx.newPage()
  await page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = () =>
      Promise.reject(new DOMException('Denied', 'NotAllowedError'))
  })
  await page.goto(origin + '/lumora/manifest.webmanifest')
  await page.evaluate(async () => {
    const c = document.createElement('canvas')
    c.width = c.height = 12
    const blob = await new Promise((r) => c.toBlob(r))
    await new Promise((ok) => {
      const r = indexedDB.open('lumora-media', 1)
      r.onupgradeneeded = () =>
        r.result.createObjectStore('media', {
          keyPath: 'id',
          autoIncrement: true,
        })
      r.onsuccess = () => {
        const t = r.result.transaction('media', 'readwrite')
        t.objectStore('media').add({ blob, name: 'Legacy.png', date: 1 })
        t.oncomplete = () => {
          r.result.close()
          ok()
        }
      }
    })
  })
  await page.goto(origin + '/lumora/')
  await page.locator('#start').evaluate((b) => b.click())
  await page.waitForFunction(() =>
    document.getElementById('failure').textContent.includes('Allow Camera'),
  )
  await page.locator('#latest').click()
  await page.getByRole('button', { name: 'Legacy.png' }).click()
  assert.equal(await page.locator('.viewer').getAttribute('alt'), 'Legacy.png')
  await ctx.close()
})
test('WebKit mobile shell, denied permissions, gallery import and offline relaunch', async () => {
  const { webkit } = await import('@playwright/test'),
    wk = await webkit.launch()
  try {
    const ctx = await wk.newContext({
        viewport: { width: 428, height: 926 },
        isMobile: true,
        hasTouch: true,
      }),
      page = await ctx.newPage(),
      errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    await page.addInitScript(() => {
      if (navigator.mediaDevices)
        navigator.mediaDevices.getUserMedia = () =>
          Promise.reject(new DOMException('Denied', 'NotAllowedError'))
    })
    await page.goto(origin + '/lumora/')
    await page.locator('#start').click()
    await page.waitForFunction(
      () => !!document.getElementById('failure').textContent,
    )
    await page.locator('#latest').click()
    await page.locator('#files').setInputFiles('docs/icon-192.png')
    await page.locator('.photos button').first().waitFor()
    await page.evaluate(() => navigator.serviceWorker.ready)
    await page.waitForFunction(() => !!navigator.serviceWorker.controller)
    networkDown = true
    await page.reload()
    await page.locator('#latest').click()
    await page.locator('.photos button').first().click()
    await page.getByRole('button', { name: 'Edit', exact: true }).click()
    await page.getByRole('button', { name: 'Save adjustments' }).click()
    assert.ok((await rows(page))[0].edited)
    assert.deepEqual(errors, [])
    await ctx.close()
  } finally {
    networkDown = false
    await wk.close()
  }
})
test('preview and export use identical off-center crop, zoom and grading', async () => {
  const ctx = await browser.newContext(),
    page = await ctx.newPage()
  await page.addInitScript(() => {
    const c = document.createElement('canvas')
    c.width = 320
    c.height = 240
    const x = c.getContext('2d')
    function draw() {
      for (let i = 0; i < 8; i++) {
        x.fillStyle = [
          '#abc',
          '#345',
          '#82b',
          '#a75',
          '#175',
          '#958',
          '#5bb',
          '#579',
        ][i]
        x.fillRect(i * 40, 0, 40, 240)
      }
    }
    draw()
    const stream = c.captureStream(10)
    setInterval(draw, 100)
    navigator.mediaDevices.getUserMedia = async () => stream
    navigator.mediaDevices.enumerateDevices = async () => []
    localStorage.setItem(
      'lumora.studio',
      JSON.stringify({
        photoRatio: '1:1',
        x: 0.85,
        y: 0.25,
        zoom: 2,
        format: 'image/png',
        grade: { profile: 'Golden Hour', exposure: -0.15 },
      }),
    )
  })
  await page.goto(origin + '/lumora/')
  await page.locator('#start').evaluate((b) => b.click())
  await page.waitForFunction(() => !document.getElementById('shutter').disabled)
  await page.waitForTimeout(400)
  const pixels = await page.evaluate(() => {
    const c = document.createElement('canvas')
    c.width = c.height = 10
    const x = c.getContext('2d')
    x.drawImage(document.getElementById('preview'), 0, 0, 10, 10)
    return Array.from(x.getImageData(0, 0, 10, 10).data)
  })
  await page.locator('#shutter').click()
  await waitRows(page, 1)
  const saved = await page.evaluate(
    () =>
      new Promise((ok) => {
        const d = indexedDB.open('lumora-media')
        d.onsuccess = () => {
          const r = d.result.transaction('media').objectStore('media').getAll()
          r.onsuccess = async () => {
            const im = await createImageBitmap(r.result[0].blob)
            const c = document.createElement('canvas')
            c.width = c.height = 10
            const x = c.getContext('2d')
            x.drawImage(im, 0, 0, 10, 10)
            ok(Array.from(x.getImageData(0, 0, 10, 10).data))
          }
        }
      }),
  )
  assert.ok(
    saved.reduce((s, v, i) => s + Math.abs(v - pixels[i]), 0) / saved.length <
      5,
  )
  await page.locator('[data-page="mine"]').click()
  assert.equal(await page.locator('#source').evaluate((v) => v.srcObject), null)
  await ctx.close()
})
test('low storage produces a recoverable capture error', async () => {
  const ctx = await browser.newContext(),
    page = await ctx.newPage()
  await page.addInitScript(() => {
    navigator.storage.estimate = async () => ({ quota: 10000, usage: 9999 })
  })
  await page.goto(origin + '/lumora/')
  await page.locator('#start').evaluate((b) => b.click())
  await page.waitForFunction(() => !document.getElementById('shutter').disabled)
  await page.locator('#shutter').click()
  await page.getByText('Storage is low.', { exact: false }).waitFor()
  assert.equal((await rows(page)).length, 0)
  await ctx.close()
})
test('installable manifest, project scope, icons and HTTPS-equivalent localhost origin', async () => {
  const { page, context } = await open()
  await page.evaluate(() => navigator.serviceWorker.ready)
  await page.waitForFunction(() => !!navigator.serviceWorker.controller)
  const cdp = await context.newCDPSession(page)
  const result = await cdp.send('Page.getAppManifest')
  assert.deepEqual(result.errors, [])
  const manifest = JSON.parse(result.data)
  assert.equal(manifest.display, 'standalone')
  assert.equal(new URL(manifest.start_url, result.url).pathname, '/lumora/')
  assert.equal(
    await page.evaluate(
      async () => new URL((await navigator.serviceWorker.ready).scope).pathname,
    ),
    '/lumora/',
  )
  assert.ok(manifest.icons.some((i) => i.purpose.includes('maskable')))
  for (const i of manifest.icons) {
    const res = await page.request.get(new URL(i.src, result.url).href)
    assert.ok(res.ok())
  }
  await context.close()
})
test('offline project autosaves edits, reopens after reload and renders a queued video', async () => {
  const { page, context, errors } = await open()
  await page.waitForFunction(() => !!navigator.serviceWorker.controller)
  await context.setOffline(true)
  await page.locator('[data-page="mine"]').click()
  await page
    .getByRole('button', { name: 'Media projects', exact: true })
    .click()
  await page.getByRole('button', { name: 'New project' }).click()
  await page.getByRole('button', { name: 'Add Color', exact: true }).click()
  await page.getByLabel('Timeline length', { exact: true }).fill('0.25')
  await page.getByLabel('Timeline length', { exact: true }).press('Tab')
  await page.getByLabel('Workspace').selectOption('Project & export')
  await page.getByLabel('Project name').fill('Offline edit')
  await page.getByLabel('Project name').press('Tab')
  for (const [label, value] of [
    ['Output width', '128'],
    ['Output height', '72'],
    ['Output / playback FPS', '12'],
  ]) {
    await page.getByLabel(label, { exact: true }).fill(value)
    await page.getByLabel(label, { exact: true }).press('Tab')
  }
  await page.getByLabel('Encoder target').selectOption('vp8')
  await page.getByText('Saved locally', { exact: true }).waitFor()
  await page.reload()
  await page.locator('[data-page="mine"]').click()
  await page
    .getByRole('button', { name: 'Media projects', exact: true })
    .click()
  await page.getByRole('button', { name: 'Offline edit', exact: true }).click()
  await page.getByLabel('Workspace').selectOption('Project & export')
  assert.equal(await page.getByLabel('Output width').inputValue(), '128')
  await page.getByRole('button', { name: 'Queue render' }).click()
  await page.getByRole('button', { name: 'Process queue' }).click()
  await waitRows(page, 1)
  const [output] = await rows(page)
  assert.equal(output.meta.exportFPS, 12)
  assert.equal(output.meta.width, 128)
  assert.deepEqual(errors, [])
  await context.close()
})
test(
  'queued neural video reconstruction reuses cached weights offline and preserves the timeline',
  { skip: !process.env.LUMORA_MODEL_FIXTURES },
  async (t) => {
    const { page, context, errors } = await open()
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
    await page.locator('[data-page="mine"]').click()
    await page.getByRole('button', { name: 'Local model packs' }).click()
    await page.getByRole('button', { name: 'Install / repair' }).click()
    await page
      .getByText('Installed · available offline', { exact: true })
      .waitFor()
    await page.locator('#close').click()
    await page.waitForFunction(() => !!navigator.serviceWorker.controller)
    await context.setOffline(true)
    await page
      .getByRole('button', { name: 'Media projects', exact: true })
      .click()
    await page.getByRole('button', { name: 'New project' }).click()
    await page.getByRole('button', { name: 'Add Text', exact: true }).click()
    await page.getByLabel('Timeline length', { exact: true }).fill('0.125')
    await page.getByLabel('Timeline length', { exact: true }).press('Tab')
    await page.getByLabel('Workspace').selectOption('Project & export')
    for (const [label, value] of [
      ['Output width', '64'],
      ['Output height', '32'],
      ['Output / playback FPS', '24'],
    ]) {
      await page.getByLabel(label, { exact: true }).fill(value)
      await page.getByLabel(label, { exact: true }).press('Tab')
    }
    await page.getByLabel('Encoder target').selectOption('vp8')
    await page
      .getByLabel('Neural 2× reconstruction mix (offline pack)')
      .fill('1')
    await page.getByRole('button', { name: 'Queue render' }).click()
    await page.getByRole('button', { name: 'Process queue' }).click()
    await waitRows(page, 1)
    const [output] = await rows(page)
    assert.equal(output.meta.neuralReconstruction, 1)
    assert.equal(output.meta.height, 32)
    assert.equal(output.meta.compositionFrames.graphics, 3)
    assert.deepEqual(errors, [])
    t.diagnostic(JSON.stringify(output.meta))
    await context.close()
  },
)
async function instrumentMedia(page, holdMic = false) {
  await page.addInitScript((hold) => {
    const devices = navigator.mediaDevices,
      original = devices.getUserMedia.bind(devices),
      clone = MediaStreamTrack.prototype.clone
    window.observedTracks = []
    window.grantMic = undefined
    window.mediaRequests = 0
    devices.getUserMedia = async (opts) => {
      window.mediaRequests++
      if (hold && opts.audio) await new Promise((ok) => (window.grantMic = ok))
      const stream = await original(opts)
      window.observedTracks.push(...stream.getTracks())
      return stream
    }
    MediaStreamTrack.prototype.clone = function () {
      const track = clone.call(this)
      window.observedTracks.push(track)
      return track
    }
  }, holdMic)
}
test('leaving Lumora ends camera, mic and cloned tracks synchronously and keeps the clip', async () => {
  const ctx = await browser.newContext({
      permissions: ['camera', 'microphone'],
    }),
    p = await ctx.newPage()
  await instrumentMedia(p)
  await p.goto(origin + '/lumora/')
  await p.locator('#start').evaluate((b) => b.click())
  await p.waitForFunction(() => !document.querySelector('#shutter').disabled)
  await p.locator('#mode').click()
  await p
    .getByRole('button', { name: 'High-speed original', exact: true })
    .click()
  await p.locator('#setup').click()
  await p.getByLabel('Record microphone').check()
  await p.locator('#close').click()
  await p.locator('#shutter').click()
  await p.waitForFunction(() => !document.querySelector('#rec').hidden)
  await p.waitForTimeout(400)
  const result = await p.evaluate(() => {
    window.dispatchEvent(new PageTransitionEvent('pagehide'))
    return observedTracks.map((t) => [t.kind, t.readyState])
  })
  assert.ok(
    result.filter(([k]) => k === 'video').length >= 2 &&
      result.some(([k]) => k === 'audio'),
  )
  assert.ok(result.every(([, state]) => state === 'ended'))
  await p.evaluate(() =>
    window.dispatchEvent(new PageTransitionEvent('pageshow')),
  )
  await waitRows(p, 1)
  assert.equal(await p.locator('#shutter').isDisabled(), true)
  await ctx.close()
})
test('a pending microphone grant cannot restart capture after suspension', async () => {
  const ctx = await browser.newContext({
      permissions: ['camera', 'microphone'],
    }),
    p = await ctx.newPage()
  await instrumentMedia(p, true)
  await p.goto(origin + '/lumora/')
  await p.locator('#start').evaluate((b) => b.click())
  await p.waitForFunction(() => !document.querySelector('#shutter').disabled)
  await p.locator('#mode').click()
  await p.getByRole('button', { name: 'Video', exact: true }).click()
  await p.locator('#setup').click()
  await p.getByLabel('Record microphone').check()
  await p.locator('#close').click()
  await p.locator('#shutter').click()
  await p.waitForFunction(() => typeof window.grantMic === 'function')
  await p.evaluate(() => {
    document.dispatchEvent(new Event('freeze'))
    grantMic()
  })
  await p.waitForFunction(
    () =>
      observedTracks.some((t) => t.kind === 'audio') &&
      observedTracks.every((t) => t.readyState === 'ended'),
  )
  assert.equal(await p.locator('#rec').isHidden(), true)
  await ctx.close()
})
test('camera stays fixed while Mine and settings scroll within their own surfaces', async () => {
  const { page, context } = await open()
  await page.waitForFunction(() =>
    document.querySelector('#finder').classList.contains('direct'),
  )
  await page.mouse.move(130, 650)
  await page.mouse.wheel(0, 1200)
  assert.deepEqual(
    await page.evaluate(() => [
      scrollY,
      document.scrollingElement.scrollHeight > innerHeight,
    ]),
    [0, false],
  )
  await page.locator('[data-page="mine"]').click()
  assert.ok(
    await page.locator('#mine').evaluate((e) => {
      e.scrollTop = 300
      return e.scrollTop > 0 && scrollY === 0
    }),
  )
  await context.close()
})
test('video guide can be shown on the viewfinder and stays out of a stabilized recording', async () => {
  const { page, context, errors } = await open()
  await page.locator('#mode').click()
  await page.getByRole('button', { name: 'Video', exact: true }).click()
  await page.locator('#setup').click()
  await page.getByLabel('Live subject-aware stabilization').fill('0.55')
  await page.locator('#close').click()
  await page.locator('#videoGuide').waitFor({ state: 'visible' })
  await page.locator('#shutter').click()
  await page.waitForFunction(() => !document.querySelector('#rec').hidden)
  await page.waitForTimeout(450)
  await page.locator('#shutter').click()
  await waitRows(page, 1)
  const [result] = await rows(page)
  assert.equal(result.meta.softwareStabilization, 0.55)
  assert.equal(result.meta.directTrack, false)
  const pixels = await page.evaluate(async () => {
    const clip = await new Promise((ok) => {
      const r = indexedDB.open('lumora-media')
      r.onsuccess = () => {
        const q = r.result.transaction('media').objectStore('media').getAll()
        q.onsuccess = () => ok(q.result[0].blob)
      }
    })
    const v = document.createElement('video')
    v.muted = true
    v.src = URL.createObjectURL(clip)
    await new Promise((ok) => (v.onloadeddata = ok))
    const c = document.createElement('canvas')
    c.width = v.videoWidth
    c.height = v.videoHeight
    const ctx = c.getContext('2d')
    ctx.drawImage(v, 0, 0)
    const data = ctx.getImageData(0, 0, c.width, c.height).data
    let hits = 0
    for (let i = 0; i < data.length; i += 4)
      if (
        data[i] > 100 &&
        data[i] < 145 &&
        data[i + 1] > 211 &&
        data[i + 2] > 222 &&
        data[i + 2] > data[i + 1] + 5
      )
        hits++
    return hits
  })
  assert.equal(pixels, 0)
  assert.deepEqual(errors, [])
  await context.close()
})
test('smooth graded preview keeps stable buffers and the installed shell is verified offline', async () => {
  const { page, context, errors } = await open()
  await page.locator('#setup').click()
  await page
    .getByLabel('Preview performance', { exact: true })
    .selectOption('Smooth')
  await page.locator('#close').click()
  await page.locator('#grade').click()
  await page.getByLabel('Profile', { exact: true }).selectOption('Golden Hour')
  await page.locator('#close').click()
  await page.waitForFunction(
    () => document.getElementById('preview').height > 200,
  )
  const heights = await page.evaluate(async () => {
    const canvas = document.querySelector('#preview'),
      seen = new Set()
    for (let i = 0; i < 30; i++) {
      await new Promise(requestAnimationFrame)
      seen.add(canvas.height)
    }
    return [...seen]
  })
  assert.equal(heights.length, 1)
  assert.ok(heights[0] <= 621)
  await page.waitForFunction(() => !!navigator.serviceWorker.controller)
  await context.setOffline(true)
  await page.locator('[data-page="mine"]').click()
  await page.getByRole('button', { name: 'Check offline download' }).click()
  await page.getByText(/Ready offline · [\d.]+ MB on this device/).waitFor()
  assert.deepEqual(errors, [])
  await context.close()
})
test('Night saves an aligned stack and keeps the five-minute setting across reloads', async () => {
  const { page, context, errors } = await open()
  await page.locator('#mode').click()
  await page.getByRole('button', { name: 'Night', exact: true }).click()
  await page.locator('#setup').click()
  const options = await page
    .getByLabel('Night duration')
    .locator('option')
    .evaluateAll((o) => o.map((a) => a.value))
  for (const duration of ['3', '5', '10', '30', '60', '300'])
    assert.ok(options.includes(duration))
  await page.getByLabel('Night duration').selectOption('3')
  await page.locator('#close').click()
  await page.locator('#shutter').click()
  await page.getByText('Night · 0:03', { exact: true }).waitFor()
  await waitRows(page, 1)
  const [result] = await rows(page)
  assert.equal(result.meta.night.duration, 3)
  assert.ok(result.meta.night.elapsed >= 2.9)
  assert.ok(result.meta.night.frames > 1)
  await page.locator('#setup').click()
  await page.getByLabel('Night duration').selectOption('300')
  await page.waitForFunction(
    () =>
      JSON.parse(localStorage.getItem('lumora.settings')).preferences
        .nightSeconds === 300,
  )
  await page.reload()
  await page.locator('#setup').click()
  assert.equal(await page.getByLabel('Night duration').inputValue(), '300')
  await page.locator('#close').click()
  await page.locator('#start').evaluate((b) => b.click())
  await page.waitForFunction(() => !document.querySelector('#shutter').disabled)
  await page.locator('#shutter').click()
  await page.getByText(/frames kept · tap shutter to finish/).waitFor()
  await page.locator('#shutter').click()
  await waitRows(page, 2)
  const second = (await rows(page))[1]
  assert.equal(second.meta.night.duration, 300)
  assert.ok(second.meta.night.elapsed < 6)
  assert.deepEqual(errors, [])
  await context.close()
})
test('lossless capture saves PNG at the available framing resolution with an original', async () => {
  const { page, context, errors } = await open()
  await page.locator('#setup').click()
  await page.getByLabel('Full resolution lossless PNG').check()
  await page.locator('#close').click()
  const [w, h] = await page
    .locator('#source')
    .evaluate((v) => [v.videoWidth, v.videoHeight])
  await page.locator('#shutter').click()
  await waitRows(page, 1)
  const [photo] = await rows(page)
  assert.equal(photo.type, 'image/png')
  assert.ok(photo.original && photo.meta.losslessEncoding)
  assert.ok(Math.abs(photo.meta.width / photo.meta.height - 0.75) < 0.01)
  assert.ok(photo.meta.height >= Math.min(h, w / 0.75) - 3)
  assert.deepEqual(errors, [])
  await context.close()
})
test('lens picker supports a deep crop and Compose uses a suggested crop with stabilization', async () => {
  const { page, context, errors } = await open()
  await page.getByRole('button', { name: 'Lenses', exact: true }).click()
  await page.getByRole('button', { name: 'Maximum crop · 20×' }).click()
  await page.waitForFunction(() =>
    document
      .querySelector('#sheetBody')
      .innerText.includes('20.00× digital crop'),
  )
  await page.getByRole('button', { name: 'Main · 1×' }).click()
  await page.locator('#close').click()
  await page.locator('#compose').click()
  await page.getByRole('button', { name: /Use suggested frame/ }).click()
  await page.locator('#shutter').click()
  await waitRows(page, 1)
  const [photo] = await rows(page)
  assert.equal(photo.meta.suggestedFrame, true)
  assert.ok(photo.meta.zoom > 1 && photo.meta.stabilizedFrames > 0)
  assert.deepEqual(errors, [])
  await context.close()
})
test('Through window restores a framed image and preserves the original', async () => {
  const { page, context, errors } = await open()
  await page.locator('#mode').click()
  await page
    .getByRole('button', { name: 'Through window', exact: true })
    .click()
  await page.locator('#setup').click()
  await page.getByLabel('Window haze and glare reduction').fill('0.85')
  await page.locator('#close').click()
  await page.locator('#shutter').click()
  await waitRows(page, 1)
  const [photo] = await rows(page)
  assert.equal(photo.meta.restoration, 'Adaptive single-image glass correction')
  assert.ok(photo.original)
  assert.deepEqual(errors, [])
  await context.close()
})
test(
  'AI auto filler runs a cached detail preview and saves reconstruction alongside the source',
  { skip: !process.env.LUMORA_MODEL_FIXTURES },
  async () => {
    const { page, context, errors } = await open()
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
    await page.locator('#mode').click()
    await page
      .getByRole('button', { name: 'AI auto filler', exact: true })
      .click()
    await page.locator('#setup').click()
    await page.getByLabel('AI effort').selectOption('Fast')
    await page
      .getByRole('button', { name: 'Install Photo Enhance pack' })
      .click()
    await page.getByRole('button', { name: 'Install / repair' }).click()
    await page
      .getByText('Installed · available offline', { exact: true })
      .waitFor()
    await page.waitForFunction(() => !!navigator.serviceWorker.controller)
    await context.setOffline(true)
    await page.locator('#close').click()
    await page
      .locator('#detailPreview')
      .waitFor({ state: 'visible', timeout: 20000 })
    await page.locator('#shutter').click()
    await page.waitForFunction(
      () => document.querySelector('#toast').textContent === 'Saved to Gallery',
      null,
      { timeout: 50000 },
    )
    const [photo] = await rows(page)
    assert.equal(photo.meta.restoration, 'AI reconstructed detail')
    assert.equal(photo.meta.effort, 'Fast')
    assert.ok(photo.original)
    assert.deepEqual(errors, [])
    await context.close()
  },
)
test(
  'Square portrait captures with requested lighting, blur, and lossless original retention',
  { skip: !process.env.LUMORA_MODEL_FIXTURES },
  async () => {
    const context = await browser.newContext({
      permissions: ['camera'],
      serviceWorkers: 'block',
      viewport: { width: 428, height: 926 },
    })
    const page = await context.newPage(),
      errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    await context.route('https://cdn.jsdelivr.net/**', async (route) => {
      const filename = route.request().url().split('/').at(-1)
      await route.fulfill({
        body: await readFile(
          'node_modules/@mediapipe/tasks-vision/wasm/' + filename,
        ),
        headers: {
          'access-control-allow-origin': '*',
          'content-type': filename.endsWith('.wasm')
            ? 'application/wasm'
            : 'text/javascript',
        },
      })
    })
    await context.route(
      'https://storage.googleapis.com/mediapipe-models/**',
      async (route) => {
        await route.fulfill({
          body: await readFile(
            process.env.LUMORA_MODEL_FIXTURES + '/portrait.tflite',
          ),
          headers: { 'access-control-allow-origin': '*' },
        })
      },
    )
    await page.goto(origin + '/lumora/')
    await page.locator('#start').evaluate((b) => b.click())
    await page.waitForFunction(
      () => !document.getElementById('shutter').disabled,
    )
    await page.locator('#mode').click()
    await page
      .getByRole('button', { name: 'Square portrait', exact: true })
      .click()
    await page.locator('#setup').click()
    await page
      .getByLabel('Portrait lighting', { exact: true })
      .selectOption('Left softbox')
    await page.getByLabel('Software portrait blur').fill('15')
    await page
      .getByLabel('Portrait focus', { exact: true })
      .selectOption('Subject assist')
    await page.getByLabel('Full resolution lossless PNG').check()
    await page.waitForFunction(
      () =>
        [...document.querySelectorAll('[data-model-status]')].some((n) =>
          n.textContent.startsWith('Ready'),
        ),
      null,
      { timeout: 60000 },
    )
    await page.locator('#close').click()
    await page
      .getByRole('button', { name: 'Subject focus', exact: true })
      .waitFor()
    await page.locator('#shutter').click()
    await waitRows(page, 1)
    const [photo] = await rows(page)
    assert.equal(photo.meta.width, photo.meta.height)
    assert.equal(photo.type, 'image/png')
    assert.equal(photo.meta.portrait.lighting, 'Left softbox')
    assert.equal(photo.meta.portrait.blur, 15)
    assert.ok(photo.original)
    assert.deepEqual(errors, [])
    await context.close()
  },
)
test('moving Compose overlay follows the subject and rejects a suggestion from an old zoom', async () => {
  const context = await browser.newContext({
      viewport: { width: 428, height: 926 },
    }),
    page = await context.newPage(),
    errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.addInitScript(() => {
    const source = document.createElement('canvas')
    source.width = 300
    source.height = 400
    const ctx = source.getContext('2d')
    window.subjectX = 90
    const draw = () => {
      ctx.fillStyle = '#212124'
      ctx.fillRect(0, 0, 300, 400)
      ctx.fillStyle = '#e4eee0'
      ctx.fillRect(window.subjectX - 26, 130, 52, 76)
      for (let y = 0; y < 6; y++)
        for (let x = 0; x < 4; x++) {
          ctx.fillStyle = (y * 3 + x) % 4 ? '#264b66' : '#c5a943'
          ctx.fillRect(window.subjectX - 23 + x * 12, 133 + y * 12, 8, 9)
        }
    }
    draw()
    setInterval(draw, 32)
    navigator.mediaDevices.getUserMedia = async () => source.captureStream(30)
    navigator.mediaDevices.enumerateDevices = async () => []
  })
  await page.goto(origin + '/lumora/')
  await page.locator('#start').evaluate((b) => b.click())
  await page.waitForFunction(() => !document.querySelector('#shutter').disabled)
  await page.locator('#compose').click()
  await page.locator('#applyShot').waitFor()
  await page.waitForFunction(() =>
    document.getElementById('target').style.transform.includes('px'),
  )
  const start = await page.locator('#target').boundingBox()
  await page.evaluate(async () => {
    for (let i = 0; i < 15; i++) {
      window.subjectX += 5
      await new Promise((r) => setTimeout(r, 65))
    }
  })
  await page.waitForFunction(
    (old) =>
      document.getElementById('target').getBoundingClientRect().x - old > 45,
    start.x,
  )
  await page.evaluate(() => {
    const zoom = [...document.querySelectorAll('#zooms button')].find(
      (b) => b.textContent === '2×',
    )
    zoom.click()
    document.getElementById('applyShot').click()
  })
  await page.waitForFunction(
    () => document.querySelector('#zooms button.selected').textContent === '2×',
  )
  await page.locator('#shutter').click()
  await waitRows(page, 1)
  const [photo] = await rows(page)
  assert.equal(photo.meta.zoom, 2)
  assert.equal(photo.meta.suggestedFrame, undefined)
  assert.deepEqual(errors, [])
  await context.close()
})
