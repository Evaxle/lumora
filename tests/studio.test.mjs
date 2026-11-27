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
        const r = indexedDB.open('lumora-media', 1)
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
  await page.waitForFunction(() => !document.getElementById('target').hidden)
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
  await page.goto(origin + '/lumora/')
  await page.locator('#start').evaluate((b) => b.click())
  await page.waitForFunction(() =>
    document.getElementById('failure').textContent.includes('Allow Camera'),
  )
  await page.evaluate(async () => {
    const c = document.createElement('canvas')
    c.width = c.height = 12
    const blob = await new Promise((r) => c.toBlob(r))
    await new Promise((ok) => {
      const r = indexedDB.open('lumora-media', 1)
      r.onsuccess = () => {
        const t = r.result.transaction('media', 'readwrite')
        t.objectStore('media').add({ blob, name: 'Legacy.png', date: 1 })
        t.oncomplete = ok
      }
    })
  })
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
        const d = indexedDB.open('lumora-media', 1)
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
