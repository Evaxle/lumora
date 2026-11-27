import './style.css'
import {
  baseGrade,
  blobOf,
  clamp,
  crop,
  defaults,
  delay,
  filename,
  isVideo,
  load,
  modes,
  profiles,
  ratio,
  ratios,
  surface,
  type Prefs,
} from './core'
import { Camera, formats } from './camera'
import { Renderer, thumbnail, type Frame } from './render'
import { parseCube, type Cube } from './grade'
import { put } from './store'
import { gallery, importMedia, latest, release } from './gallery'
import { adjustments } from './editor'
import { recoverClips } from './spool'
import { Recorder } from './record'
import { rectify } from './document'
import { Stabilizer } from './motion'
import { Panorama } from './panorama'
import { stack, fuse } from './stack'
import {
  $,
  body,
  button,
  choices,
  download,
  el,
  entry,
  file,
  iconize,
  panel,
  range,
  safe,
  say,
  select,
  sheet,
  toggle,
} from './ui'
const p = load(),
  v = $<HTMLVideoElement>('source'),
  cam = new Camera(v),
  preview = new Renderer($<HTMLCanvasElement>('preview')),
  finder = $('finder'),
  shutter = $<HTMLButtonElement>('shutter'),
  bubble = $('bubble'),
  an = surface(128, 96),
  ac = an.getContext('2d', { willReadFrequently: true })!,
  worker = new Worker(new URL('./analyze.worker.ts', import.meta.url), {
    type: 'module',
  })
const save = () => {
  try {
    localStorage.setItem('lumora.studio', JSON.stringify(p))
  } catch {
    say('Preferences could not be saved')
  }
}
let page = 'camera',
  busy = false,
  starting = false,
  permitted = false,
  record: Recorder | undefined,
  stopPending = false,
  loop = 0,
  fallbackLoop = false,
  lastTime = -1,
  analysisAt = 0,
  pending = false,
  analysisMs = 0,
  analysisGen = 0,
  analysisStart = 0,
  report: any,
  point: { x: number; y: number } | undefined,
  aligned = 0,
  framed = false,
  stageTime = 0,
  autoReady = true,
  lastAuto = 0,
  qualityWarning = '',
  manualZoom = false,
  output: Renderer | undefined,
  model: typeof import('./models') | undefined,
  modelStatus = 'Disabled',
  objReady = false,
  portraitReady = false,
  modelBusy = false,
  objects: Awaited<ReturnType<typeof import('./models').detect>>['objects'] =
    [],
  sceneClass = '',
  detecting = false,
  inferred = 0,
  modelLatency = 0,
  externalCube: Cube | undefined,
  refURL = '',
  horizon: number | undefined,
  storageFree = Infinity
let lastPreview = 0,
  stalled = 0,
  recoveries = 0,
  lastCounter = 0,
  dropped = 0,
  recordInfo = 0,
  update: ServiceWorkerRegistration | undefined,
  modelAttempt = 0
let calibration: Record<string, [number, number, number, number]> = {}
try {
  calibration = JSON.parse(localStorage.getItem('lumora.calibration') || '{}')
} catch {}
let hw = 1
const measuredZoom = () =>
  Number((cam.actual as Record<string, unknown>).zoom) || 1
const frame = (): Frame => ({
  ratio: ratio(p),
  zoom: Math.max(1, p.zoom / hw),
  x: p.x,
  y: p.y,
  squeeze: p.squeeze,
  grade:
    compareGrade || (isVideo(p.mode) && !p.videoGrade)
      ? baseGrade
      : p.mode === 'Monochrome' || p.mode === 'Document'
        ? { ...p.grade, profile: 'High Contrast Monochrome' }
        : p.grade,
  cube: compareGrade ? undefined : externalCube,
  calibration: preview.gl ? calibration[cam.actual.deviceId || ''] : undefined,
})
const run = (id: string, fn: () => unknown) => {
  $(id).onclick = safe(fn)
}
function notify(title: string, sub = '') {
  bubble.hidden = !title
  bubble.querySelector('strong')!.textContent = title
  bubble.querySelector('small')!.textContent = sub
}
function place(id: string, x: number, y: number) {
  const node = $(id)
  node.style.left = x * 100 + '%'
  node.style.top = y * 100 + '%'
}
function resetAI() {
  analysisGen++
  report = undefined
  objects = []
  point = undefined
  aligned = 0
  framed = false
  manualZoom = false
  stageTime = performance.now()
  autoReady = true
  for (const id of ['aim', 'target', 'frame']) $(id).hidden = true
  $('particles').hidden = !p.compose || !cam.stream
  notify(
    p.compose && cam.stream ? 'AI is analyzing' : '',
    p.compose ? 'Please hold still' : '',
  )
  $('compose').querySelector('span')!.textContent = ''
}
function drawGuides() {
  const s = $('guides')
  let d = ''
  const lines = (a: number[]) =>
    a.map((x) => 'M' + x + ' 0v100 M0 ' + x + 'h100').join(' ')
  switch (p.grid) {
    case 'Thirds':
      d = lines([33.333, 66.667])
      break
    case 'Golden ratio':
      d = lines([38.2, 61.8])
      break
    case 'Golden spiral': {
      let pts = []
      for (let i = 0; i <= 230; i++) {
        const a = i / 23,
          r = 1.1 * Math.exp(0.306 * a)
        pts.push(
          (i ? 'L' : 'M') +
            (61.8 + 2.4 * r * Math.cos(a)) +
            ' ' +
            (38.2 + 2.4 * r * Math.sin(a)),
        )
      }
      d = pts.join(' ')
      break
    }
    case 'Crosshair':
      d = 'M43 50h14 M50 43v14'
      break
    case 'Diagonals':
      d = 'M0 0l100 100 M100 0L0 100'
      break
    case 'Symmetry':
      d = lines([50])
      break
    case 'Safe area':
      d = 'M5 5h90v90H5z M10 10h80v80H10z'
      break
    case 'Horizon': {
      const rad = ((horizon ?? 0) * Math.PI) / 180
      d =
        'M20 ' +
        (50 - Math.sin(rad) * 30) +
        ' L80 ' +
        (50 + Math.sin(rad) * 30) +
        ' M50 45v10'
      break
    }
  }
  s.innerHTML = d ? '<path d="' + d + '"/>' : ''
}
function sync() {
  document.documentElement.style.setProperty('--vf', String(ratio(p)))
  $('mode').textContent = p.mode
  finder.classList.toggle('letter', p.letterbox)
  $('stage').classList.toggle('outside', p.outside)
  shutter.classList.toggle('video', isVideo(p.mode))
  shutter.classList.toggle('ai', p.compose)
  $('compose').classList.toggle('on', p.compose)
  $('priority').hidden = !p.compose
  $('finderBottom').classList.toggle('composing', p.compose)
  const zooms = $('zooms')
  zooms.replaceChildren()
  const cap = cam.caps.zoom,
    zs = [1, 2, 4, 8]
  if (cap && 'min' in Object(cap) && (cap as any).min <= 0.5) zs.unshift(0.5)
  if (!zs.includes(p.zoom)) zs.push(p.zoom)
  zs.sort((a, b) => a - b)
  for (const z of zs) {
    const b = button(z + '×', () =>
      p.compose && z === p.zoom ? zoomPanel() : setZoom(z),
    )
    b.classList.toggle('selected', p.zoom === z)
    zooms.append(b)
  }
  const pr = $('priority')
  pr.replaceChildren()
  for (const name of p.priority === 'Balanced'
    ? ['Compose', 'Balanced', 'Quality']
    : ['Compose', 'Quality']) {
    const b = button(name, () => {
      p.priority = name
      save()
      sync()
    })
    b.classList.toggle('selected', name === p.priority)
    pr.append(b)
  }
  drawGuides()
  save()
}
let zoomQueue = Promise.resolve(),
  compareGrade = false
function setZoom(value: number, manual = true) {
  if (manual) manualZoom = true
  const track = cam.track
  zoomQueue = zoomQueue
    .catch(() => {})
    .then(async () => {
      if (track !== cam.track) return
      const cap = cam.caps.zoom as
        | { min: number; max: number; step: number }
        | undefined
      let z = Number(
        clamp(
          value,
          cap?.min && cap.min < 1 ? cap.min : 1,
          Math.max(8, cap?.max || 1),
        ).toFixed(2),
      )
      if (cap?.max) {
        const target = clamp(
          cap.min +
            Math.round((z - cap.min) / (cap.step || 0.01)) * (cap.step || 0.01),
          cap.min,
          cap.max,
        )
        try {
          await cam.set('zoom', target)
        } catch {}
        hw = measuredZoom()
        if (z < 1 && hw >= 1) z = 1
      } else hw = 1
      p.zoom = Math.max(hw, z)
      qualityWarning =
        z / hw >= 4 ? 'Heavy digital crop reduces captured detail.' : ''
      sync()
      if (qualityWarning && manual) say(qualityWarning)
    })
  return zoomQueue
}
function zoomPanel() {
  const b = panel('Zoom')
  range(
    b,
    'Effective magnification',
    p.zoom,
    Math.min(1, (cam.caps.zoom as any)?.min || 1),
    Math.max(8, (cam.caps.zoom as any)?.max || 1),
    0.1,
    (v) => setZoom(v),
  )
  b.append(
    el(
      'p',
      'Camera zoom ' +
        hw.toFixed(1) +
        '× · digital crop ' +
        frame().zoom.toFixed(1) +
        '×. Camera zoom can include internal digital processing. ' +
        qualityWarning,
    ),
  )
}
async function storage() {
  const s = await navigator.storage?.estimate?.()
  if (s?.quota) storageFree = s.quota - (s.usage || 0)
  return s
}
async function start() {
  if (page !== 'camera' || document.hidden || starting || record) return
  starting = true
  shutter.disabled = true
  $('failure').textContent = 'Opening camera…'
  try {
    let ok
    try {
      ok = await cam.open(p.device, p.resolution, p.fps)
    } catch (e) {
      if (p.device && (e as Error).name === 'OverconstrainedError') {
        p.device = ''
        ok = await cam.open('', p.resolution, p.fps)
      } else throw e
    }
    if (!ok) return
    permitted = true
    hw = measuredZoom()
    $('startPanel').hidden = true
    $<HTMLButtonElement>('torch').disabled = !cam.caps.torch
    cam.track!.onended = () => {
      if (page === 'camera' && !document.hidden) safe(interrupt)()
    }
    shutter.disabled = false
    lastPreview = performance.now()
    stalled = 0
    lastCounter = 0
    lastTime = -1
    await setZoom(p.zoom, false)
    resetAI()
    begin()
    if (
      p.objects ||
      p.mode === 'Portrait' ||
      (p.mode === 'Cinematic video' && p.cinemaBlur)
    )
      safe(() => prepareModels())()
    await storage()
  } catch (e) {
    if (!document.hidden && page === 'camera') {
      $('failure').textContent =
        (e as Error).name === 'NotAllowedError'
          ? 'Allow Camera in Safari’s website settings, then try again.'
          : String((e as Error).message)
      $('startPanel').hidden = false
    }
  } finally {
    starting = false
  }
}
async function interrupt() {
  if (record) await finish()
  stop()
  if (page === 'camera' && permitted && !document.hidden) await start()
}
function stop() {
  cinemaMask = undefined
  stabilizer.reset()
  pano = new Panorama()
  cam.stop()
  if (fallbackLoop) cancelAnimationFrame(loop)
  else v.cancelVideoFrameCallback?.(loop)
  loop = 0
  shutter.disabled = true
  $('startPanel').hidden = false
  $('failure').textContent = ''
  $('scope').hidden = true
  resetAI()
}
function modelProgress(s: string) {
  modelStatus = s
  if (p.mode === 'Portrait' && !portraitReady && cam.stream && !sheet.open)
    notify('Preparing portrait', s)
  document
    .querySelectorAll('[data-model-status]')
    .forEach((n) => (n.textContent = s))
}
async function prepareModels() {
  if (modelBusy) return
  modelBusy = true
  const attempt = ++modelAttempt
  try {
    modelStatus = 'Loading vision runtime and model assets…'
    model = await import('./models')
    if (p.objects && !objReady) {
      await model.models('objects', modelProgress)
      objReady = true
    }
    if (
      (p.mode === 'Portrait' ||
        (p.mode === 'Cinematic video' && p.cinemaBlur)) &&
      !portraitReady
    ) {
      await model.models('portrait', modelProgress)
      portraitReady = true
    }
    modelProgress('Ready · ' + model.backend())
  } catch (e) {
    modelStatus = 'Model unavailable · ' + (e as Error).message
    say(modelStatus)
  } finally {
    modelBusy = false
    if (!p.compose && portraitReady) notify('')
    if (attempt === modelAttempt && page === 'mine') mine()
  }
}
function begin() {
  if (loop) return
  const schedule = () => {
    if (!cam.stream || document.hidden || page !== 'camera') {
      loop = 0
      return
    }
    if (typeof v.requestVideoFrameCallback === 'function') {
      fallbackLoop = false
      loop = v.requestVideoFrameCallback((now, m) => {
        if (lastCounter)
          dropped += Math.max(0, m.presentedFrames - lastCounter - 1)
        lastCounter = m.presentedFrames
        tick(now)
        schedule()
      })
    } else {
      fallbackLoop = true
      loop = requestAnimationFrame((now) => {
        if (v.currentTime !== lastTime) {
          lastTime = v.currentTime
          tick(now)
        }
        schedule()
      })
    }
  }
  schedule()
}
const outside = surface(1, 1)
outside.className = 'surround'
$('stage').prepend(outside)
const stabilizer = new Stabilizer()
const cinemaSource = surface(1, 1),
  cinemaForeground = surface(1, 1),
  cinemaBG = surface(1, 1)
let cinemaMask: HTMLCanvasElement | undefined,
  maskPending = false,
  maskAt = 0
function cinematicSource(now: number): CanvasImageSource {
  if (p.mode !== 'Cinematic video' || !p.cinemaBlur || !portraitReady || !model)
    return v
  if (!maskPending && now - maskAt > Math.max(180, modelLatency * 4)) {
    const gen = cam.generation,
      probe = surface(192, (192 * v.videoHeight) / v.videoWidth)
    probe.getContext('2d')!.drawImage(v, 0, 0, probe.width, probe.height)
    maskPending = true
    maskAt = now
    model
      .mask(probe)
      .then((m) => {
        if (gen === cam.generation) cinemaMask = m
      })
      .catch((e) => {
        p.cinemaBlur = false
        say(e)
      })
      .finally(() => (maskPending = false))
  }
  if (!cinemaMask) return v
  const w = v.videoWidth,
    h = v.videoHeight
  for (const c of [cinemaSource, cinemaForeground]) {
    if (c.width !== w) c.width = w
    if (c.height !== h) c.height = h
  }
  const bgW = Math.max(2, Math.floor(w / (1 + p.blur * 2)))
  if (cinemaBG.width !== bgW) {
    cinemaBG.width = bgW
    cinemaBG.height = Math.max(2, Math.round((bgW * h) / w))
  }
  cinemaBG.getContext('2d')!.drawImage(v, 0, 0, cinemaBG.width, cinemaBG.height)
  const fg = cinemaForeground.getContext('2d')!
  fg.globalCompositeOperation = 'copy'
  fg.drawImage(v, 0, 0)
  fg.globalCompositeOperation = 'destination-in'
  fg.drawImage(cinemaMask, 0, 0, w, h)
  const c = cinemaSource.getContext('2d')!
  c.drawImage(cinemaBG, 0, 0, w, h)
  c.drawImage(cinemaForeground, 0, 0)
  return cinemaSource
}
function tick(now: number) {
  if (!cam.stream || !v.videoWidth) return
  lastPreview = now
  const f = frame()
  if (record && output) {
    f.ratio = output.canvas.width / output.canvas.height
    document.documentElement.style.setProperty('--vf', String(f.ratio))
  }
  if (isVideo(p.mode) && p.stabilize) {
    stabilizer.sample(v, now)
    f.zoom *= 1 + 0.18 * p.stabilize
    const rc = crop(
      v.videoWidth,
      v.videoHeight,
      f.ratio,
      f.zoom,
      f.x,
      f.y,
      f.squeeze,
    )
    f.x = clamp(
      f.x +
        (stabilizer.x * p.stabilize) / Math.max(0.01, 1 - rc.w / v.videoWidth),
    )
    f.y = clamp(
      f.y +
        (stabilizer.y * p.stabilize) / Math.max(0.01, 1 - rc.h / v.videoHeight),
    )
  }
  try {
    const w = Math.min(
      v.videoWidth,
      Math.round(
        finder.clientWidth * Math.min(devicePixelRatio, preview.gl ? 2 : 1),
      ),
      preview.gl ? 1440 : 520,
    )
    const liveSource = cinematicSource(now)
    preview.draw(liveSource, v.videoWidth, v.videoHeight, f, w, w / f.ratio)
    if (p.outside) {
      outside.width = 160
      outside.height = (160 * v.videoHeight) / v.videoWidth
      outside
        .getContext('2d')!
        .drawImage(v, 0, 0, outside.width, outside.height)
      const rc = crop(
          v.videoWidth,
          v.videoHeight,
          f.ratio,
          f.zoom,
          f.x,
          f.y,
          f.squeeze,
        ),
        sx = finder.clientWidth / rc.w,
        sy = finder.clientHeight / rc.h
      Object.assign(outside.style, {
        width: v.videoWidth * sx + 'px',
        height: v.videoHeight * sy + 'px',
        left: finder.offsetLeft - rc.x * sx + 'px',
        top: finder.offsetTop - rc.y * sy + 'px',
      })
    }
    if (record && output && !stopPending && record.startTime) {
      output.draw(
        liveSource,
        v.videoWidth,
        v.videoHeight,
        f,
        output.canvas.width,
        output.canvas.height,
      )
      record.frame(now)
      if (now - recordInfo > 250) {
        recordInfo = now
        $('rec').textContent =
          (record.pausedNow ? 'Ⅱ ' : '● ') +
          new Date(Math.max(0, record.elapsed) * 1000)
            .toISOString()
            .slice(14, 19) +
          record.level()
        if (
          record.spool?.fault ||
          record.used >
            Math.min(record.spool ? Infinity : 300e6, storageFree * 0.6)
        ) {
          say('Saving clip before storage limit')
          safe(finish)()
        }
      }
    }
    if (
      (p.compose || p.monitors.length || p.monitor !== 'Off') &&
      !pending &&
      now - analysisAt >
        Math.max(p.battery ? 750 : 240, analysisMs * 2, modelLatency * 4)
    ) {
      analysisAt = now
      an.width = 128
      an.height = Math.round(128 / f.ratio)
      ac.drawImage(preview.canvas, 0, 0, an.width, an.height)
      if (
        p.compose &&
        p.objects &&
        objReady &&
        model &&
        !detecting &&
        now - inferred > Math.max(850, modelLatency * 8)
      ) {
        const tm = performance.now(),
          gen = analysisGen
        detecting = true
        inferred = now
        model
          .detect(an)
          .then((data) => {
            if (gen === analysisGen) {
              objects = data.objects
              sceneClass = data.scene
            }
            modelLatency = performance.now() - tm
          })
          .catch((e) => {
            objReady = false
            modelStatus = String(e)
            say(modelStatus)
          })
          .finally(() => (detecting = false))
      }
      const im = ac.getImageData(0, 0, an.width, an.height),
        pk = p.peakingColor
      analysisStart = performance.now()
      pending = true
      sentGen = analysisGen
      worker.postMessage(
        {
          pixels: im.data,
          w: an.width,
          h: an.height,
          point,
          sceneClass: p.objects ? sceneClass : '',
          objects: p.objects ? objects : [],
          priority: p.priority,
          zoom: p.zoom,
          monitors: [...p.monitors, p.monitor],
          peak: [1, 3, 5]
            .map((i) => parseInt(pk.slice(i, i + 2), 16))
            .concat(190),
        },
        [im.data.buffer],
      )
    }
  } catch (e) {
    say(e)
    if (record) safe(finish)()
  }
}
let sentGen = 0
worker.onerror = () => {
  pending = false
  p.compose = false
  p.monitor = 'Off'
  p.monitors = []
  sync()
  resetAI()
  say('Composition analysis stopped. Camera capture is available.')
}
worker.onmessage = ({ data: r }) => {
  pending = false
  analysisMs = performance.now() - analysisStart
  if (sentGen !== analysisGen || !cam.stream) return
  report = r
  const scope = $<HTMLCanvasElement>('scope'),
    canvas = $<HTMLCanvasElement>('overlay'),
    cx = canvas.getContext('2d')!
  canvas.width = r.w
  canvas.height = r.h
  cx.putImageData(new ImageData(r.overlay, r.w, r.h), 0, 0)
  const names = [
    'Luma histogram',
    'RGB histogram',
    'Waveform',
    'RGB parade',
    'Vectorscope',
  ].filter((name) => p.monitors.includes(name) || p.monitor === name)
  const scopes = $('scopeStack')
  while (scopes.children.length > Math.max(1, names.length))
    scopes.lastElementChild?.remove()
  scope.hidden = !names.length
  names.forEach((name, i) => {
    let scope = scopes.children[i] as HTMLCanvasElement | undefined
    if (!scope) {
      scope = el('canvas')
      scopes.append(scope)
    }
    scope.hidden = false
    scope.setAttribute('aria-label', name)
    const ctx = scope.getContext('2d')!
    if (name.includes('histogram')) {
      scope.width = 128
      scope.height = 60
      ctx.clearRect(0, 0, 128, 60)
      const ids = name === 'RGB histogram' ? [1, 2, 3] : [0]
      ctx.globalCompositeOperation = 'lighter'
      for (const id of ids) {
        const max = Math.max(...r.bins[id])
        ctx.fillStyle = ['#eee', '#b53939', '#399f45', '#446bc3'][id]
        r.bins[id].forEach((n: number, i: number) => {
          const h = (n / max) * 59
          ctx.fillRect(i * 2, 60 - h, 2, h)
        })
      }
    } else {
      scope.width =
        name === 'Vectorscope' ? 64 : name === 'RGB parade' ? 126 : 128
      scope.height = 64
      ctx.putImageData(
        new ImageData(
          name === 'Vectorscope'
            ? r.vectors
            : name === 'RGB parade'
              ? r.parade
              : r.wave,
          scope.width,
          64,
        ),
        0,
        0,
      )
    }
  })
  if (!p.compose || performance.now() - stageTime < 850) return
  $('particles').hidden = true
  place('target', r.center.x, r.center.y)
  place('aim', r.ax, r.ay)
  $('target').hidden = $('aim').hidden = false
  if (r.aligned && r.movement < 18) aligned++
  else aligned = Math.max(0, aligned - 1)
  if (aligned >= 3 && !framed) {
    framed = true
    if (p.autoGrade) {
      applySuggested(false)
    }
    $('frame').style.transformOrigin =
      r.center.x * 100 + '% ' + r.center.y * 100 + '%'
    $('frame').hidden = false
    setTimeout(() => ($('frame').hidden = true), 650)
  } else if (!aligned) {
    framed = false
    autoReady = true
  }
  $('compose').querySelector('span')!.textContent = r.guide
  if (!framed)
    notify(
      'Aim at the colored ring',
      p.score ? 'Guidance ' + r.score + '/100' : '',
    )
  else
    notify(
      r.scene + ' · ' + r.profile,
      p.explain ? r.reason : p.score ? 'Guidance ' + r.score + '/100' : '',
    )
  if (
    p.autoZoom &&
    !manualZoom &&
    framed &&
    r.guide === 'Zoom In More' &&
    performance.now() - lastAuto > 3000 &&
    p.zoom < 6
  ) {
    lastAuto = performance.now()
    safe(() => setZoom(Math.min(6, p.zoom * 1.5), false))()
  }
  if (
    p.autoCapture &&
    autoReady &&
    framed &&
    r.score >= p.threshold &&
    r.detail > 9 &&
    r.clipped < 0.12 &&
    r.movement < 4 &&
    !busy &&
    !record &&
    !isVideo(p.mode) &&
    !sheet.open &&
    performance.now() - lastAuto > 6000
  ) {
    lastAuto = performance.now()
    autoReady = false
    safe(capture)()
  }
}
let pano = new Panorama()
let locationFix: { lat: number; lon: number } | undefined
let background: HTMLImageElement | undefined
async function portrait(c: HTMLCanvasElement) {
  if (!portraitReady || !model)
    throw Error('Portrait requires the downloaded segmentation model')
  const maskIn = surface(256, (256 * c.height) / c.width)
  maskIn.getContext('2d')!.drawImage(c, 0, 0, maskIn.width, maskIn.height)
  const m = await model.mask(maskIn),
    fg = surface(c.width, c.height),
    fc = fg.getContext('2d')!,
    out = surface(c.width, c.height),
    oc = out.getContext('2d')!
  fc.drawImage(c, 0, 0)
  fc.globalCompositeOperation = 'destination-in'
  fc.drawImage(m, 0, 0, c.width, c.height)
  if (p.background === 'Image' && background) {
    const rc = crop(
      background.naturalWidth,
      background.naturalHeight,
      c.width / c.height,
    )
    oc.drawImage(background, rc.x, rc.y, rc.w, rc.h, 0, 0, c.width, c.height)
  } else if (p.background === 'Black') {
    oc.fillStyle = '#080808'
    oc.fillRect(0, 0, c.width, c.height)
  } else {
    const s = Math.max(1, Math.round(1 + p.blur * 2)),
      small = surface(c.width / s, c.height / s)
    small.getContext('2d')!.drawImage(c, 0, 0, small.width, small.height)
    oc.imageSmoothingEnabled = true
    oc.imageSmoothingQuality = 'high'
    oc.drawImage(small, 0, 0, c.width, c.height)
  }
  oc.drawImage(fg, 0, 0)
  return out
}
async function shot(src?: HTMLCanvasElement) {
  const gen = cam.generation,
    s = src
      ? {
          image: src as CanvasImageSource,
          w: src.width,
          h: src.height,
          original: undefined,
          close: () => {},
        }
      : await cam.still()
  const f = frame(),
    r = new Renderer(surface(1, 1))
  try {
    if (gen !== cam.generation) throw Error('Capture interrupted')
    let image = s.image,
      w = s.w,
      h = s.h
    const streamRatio = v.videoWidth / v.videoHeight
    if (Math.abs(w / h - streamRatio) > 0.012) {
      const rr = crop(w, h, streamRatio),
        bridge = surface(rr.w, rr.h)
      bridge
        .getContext('2d')!
        .drawImage(
          image,
          rr.x,
          rr.y,
          rr.w,
          rr.h,
          0,
          0,
          bridge.width,
          bridge.height,
        )
      image = bridge
      w = bridge.width
      h = bridge.height
    }
    const rc = crop(w, h, f.ratio, f.zoom, f.x, f.y, f.squeeze)
    r.draw(image, w, h, f, rc.w * f.squeeze, rc.h)
    const c =
      p.mode === 'Portrait'
        ? await portrait(r.canvas)
        : p.mode === 'Document'
          ? rectify(r.canvas)
          : r.canvas
    let original = s.original
    if (p.original && !original) {
      const full = surface(s.w, s.h)
      full.getContext('2d')!.drawImage(s.image, 0, 0)
      original = await blobOf(full, 'image/png')
    }
    if (p.dedup) {
      const check = surface(8, 8),
        cc = check.getContext('2d')!
      cc.drawImage(c, 0, 0, 8, 8)
      const data = cc.getImageData(0, 0, 8, 8).data,
        sig = Array.from({ length: 64 }, (_, i) =>
          Math.round((data[i * 4] + data[i * 4 + 1] + data[i * 4 + 2]) / 3),
        )
      const prev = JSON.parse(
        sessionStorage.getItem('lumora.lastPrint') || '[]',
      ) as number[]
      sessionStorage.setItem('lumora.lastPrint', JSON.stringify(sig))
      if (
        prev.length === 64 &&
        sig.reduce((s, v, i) => s + Math.abs(v - prev[i]), 0) / 64 < 3
      )
        say('Very similar framing to your last photograph')
    }
    let blob = await blobOf(c, p.format, p.quality)
    if ((p.metadata || (p.geo && locationFix)) && blob.type === 'image/jpeg') {
      const { metadata } = await import('./metadata')
      blob = await metadata(
        blob,
        c.width,
        c.height,
        p.metadata ? s.original : undefined,
        p.geo ? locationFix : undefined,
      )
    }
    const thumb = await blobOf(thumbnail(c))
    await put({
      blob,
      thumb,
      original: p.original ? original : undefined,
      name: filename(blob),
      date: Date.now(),
      album: p.session,
      meta: {
        mode: p.mode,
        width: c.width,
        height: c.height,
        source: cam.actual,
        zoom: p.zoom,
        digitalZoom: f.zoom,
        ratio: f.ratio,
        grade: { ...p.grade },
        analysis:
          p.compose && report
            ? {
                subject: report.label,
                scene: report.scene,
                score: report.score,
                recommendation: report.guide,
                components: report.components,
                settings: report.suggested,
              }
            : undefined,
      },
    })
  } finally {
    s.close()
    r.destroy()
  }
}
async function bracket() {
  const t = cam.track,
    cap = cam.caps.exposureCompensation as any
  if (!t || !cap?.step || cap.min === cap.max)
    throw Error('Exposure bracketing needs hardware exposure compensation')
  const initial = Number((cam.actual as any).exposureCompensation || 0),
    images: HTMLCanvasElement[] = []
  try {
    for (const ev of [
      ...new Set(
        [-1, 0, 1].map((n) =>
          clamp(
            initial + Math.round(n / cap.step) * cap.step,
            cap.min,
            cap.max,
          ),
        ),
      ),
    ]) {
      if (t !== cam.track) throw Error('Capture interrupted')
      await cam.set('exposureCompensation', ev)
      await delay(350)
      const c = surface(v.videoWidth, v.videoHeight)
      c.getContext('2d')!.drawImage(v, 0, 0)
      if (p.mode === 'Bracket') await shot(c)
      else images.push(c)
    }
    if (p.mode === 'HDR fusion') await shot(fuse(images))
  } finally {
    if (cam.track === t) await cam.set('exposureCompensation', initial)
  }
}
async function finish() {
  if (!record || stopPending) return
  stopPending = true
  const current = record
  try {
    await current.stop()
    say('Clip saved')
    await latest()
  } finally {
    record = undefined
    output?.destroy()
    output = undefined
    stopPending = false
    $('rec').hidden = true
    shutter.classList.remove('record')
    $('mode').textContent = p.mode
    sync()
  }
}
async function capture() {
  if (record) return finish()
  if (busy || !cam.stream) return
  busy = true
  const gen = cam.generation
  shutter.classList.add('busy')
  try {
    if (storageFree < 4e6)
      throw Error('Storage is low. Export captures and free space first.')
    for (let t = p.seconds; t > 0; t--) {
      notify(String(t))
      await delay(1000)
      if (gen !== cam.generation) throw Error('Timer cancelled')
    }
    if (isVideo(p.mode)) {
      const f = frame(),
        rc = crop(
          v.videoWidth,
          v.videoHeight,
          f.ratio,
          f.zoom,
          f.x,
          f.y,
          f.squeeze,
        ),
        scale = Math.min(
          1,
          (p.outputEdge || p.resolution) / Math.min(rc.w * f.squeeze, rc.h),
        )
      output = new Renderer(surface(1, 1))
      output.draw(
        v,
        v.videoWidth,
        v.videoHeight,
        f,
        Math.max(2, Math.floor((rc.w * f.squeeze * scale) / 2) * 2),
        Math.max(2, Math.floor((rc.h * scale) / 2) * 2),
      )
      const next = new Recorder(
        structuredClone(p),
        output.canvas,
        cam.actual,
        safe(finish),
      )
      try {
        await next.start()
        if (gen !== cam.generation) {
          if (next.recorder?.state === 'recording') next.recorder.stop()
          throw Error('Camera interrupted')
        }
      } catch (e) {
        next.cleanup()
        output.destroy()
        output = undefined
        throw e
      }
      record = next
      $('rec').hidden = false
      shutter.classList.add('record')
      $('mode').textContent = 'Clip controls'
      return
    }
    if (p.mode === 'Panorama') {
      pano.add(v)
      say(
        pano.frames.length +
          ' frame(s). Pan right, or open Camera modes to finish.',
      )
      if (pano.frames.length === 8) await finishPano()
      return
    }
    if (p.mode === 'Best frame') {
      let best = -1,
        winning: HTMLCanvasElement | undefined
      for (let n = 0; n < 5; n++) {
        if (cam.generation !== gen) throw Error('Capture interrupted')
        const c = surface(v.videoWidth, v.videoHeight),
          cx = c.getContext('2d')!
        cx.drawImage(v, 0, 0)
        const t = surface(96, 72),
          x = t.getContext('2d')!
        x.drawImage(c, 0, 0, 96, 72)
        const d = x.getImageData(0, 0, 96, 72).data
        let value = 0
        for (let i = 388; i < d.length; i += 4)
          value +=
            Math.abs(d[i + 1] - d[i - 3]) + Math.abs(d[i + 1] - d[i - 383])
        if (value > best) {
          best = value
          winning = c
        }
        await delay(80)
      }
      await shot(winning)
      await latest()
      say('Sharpest of five frames saved')
      return
    }
    if (p.mode === 'Portrait' && !portraitReady)
      throw Error('Wait for the portrait model or select Photo.')
    if (['Night', 'Long exposure', 'Light trails'].includes(p.mode))
      await shot(
        await stack(
          v,
          p.mode,
          p.stack,
          () => cam.generation === gen,
          (s) => notify(s),
        ),
      )
    else if (['Bracket', 'HDR fusion'].includes(p.mode)) await bracket()
    else {
      for (let i = 0; i < (p.mode === 'Burst' ? 5 : 1); i++) {
        if (gen !== cam.generation) throw Error('Capture interrupted')
        await shot()
        if (p.mode === 'Burst') await delay(90)
      }
    }
    finder.classList.remove('snap')
    void finder.offsetWidth
    finder.classList.add('snap')
    navigator.vibrate?.(12)
    await latest()
    say('Saved to Gallery')
    await storage()
  } finally {
    busy = false
    shutter.classList.remove('busy')
    if (!p.compose) notify('')
  }
}
function gridPanel() {
  const b = panel('Viewfinder tools')
  select(
    b,
    'Composition guide',
    [
      'Off',
      'Thirds',
      'Golden ratio',
      'Golden spiral',
      'Crosshair',
      'Diagonals',
      'Symmetry',
      'Safe area',
      'Horizon',
    ],
    p.grid,
    async (value) => {
      if (value === 'Horizon') {
        const D = (window as any).DeviceOrientationEvent
        if (!D) throw Error('Orientation sensor unavailable')
        if (D.requestPermission && (await D.requestPermission()) !== 'granted')
          throw Error('Orientation permission denied')
      }
      p.grid = value
      sync()
    },
  )
  b.append(el('h3', 'Monitoring'))
  for (const name of [
    'Luma histogram',
    'RGB histogram',
    'Waveform',
    'RGB parade',
    'Vectorscope',
    'Zebras',
    'Clipping',
    'False color',
    'Focus peaking',
  ]) {
    toggle(b, name, p.monitors.includes(name) || p.monitor === name, (on) => {
      p.monitors = [
        ...new Set(
          [...p.monitors, p.monitor].filter((v) => v !== 'Off' && v !== name),
        ),
      ]
      p.monitor = 'Off'
      if (on) p.monitors.push(name)
      $('scopeStack')
        .querySelectorAll('canvas')
        .forEach((c) => (c.hidden = true))
      const overlay = $<HTMLCanvasElement>('overlay')
      overlay.width = overlay.width
      analysisGen++
      sync()
    })
  }
  entry(
    b,
    'Peaking color',
    p.peakingColor,
    (v) => {
      p.peakingColor = v
      save()
    },
    'color',
  )
  b.append(el('p', 'Monitoring guides are excluded from captures.'))
}
function framing() {
  const b = panel('Framing'),
    key = isVideo(p.mode) ? 'videoRatio' : 'photoRatio'
  choices(b, ratios, p[key], (r) => {
    p[key] = r
    sync()
    framing()
  })
  if (p[key] === 'Custom') {
    entry(
      b,
      'Width',
      String(p.customW),
      (v) => {
        p.customW = clamp(+v || 1, 1, 10000)
        sync()
      },
      'number',
    )
    entry(
      b,
      'Height',
      String(p.customH),
      (v) => {
        p.customH = clamp(+v || 1, 1, 10000)
        sync()
      },
      'number',
    )
  }
  const custom: Record<string, [number, number]> = JSON.parse(
    localStorage.getItem('lumora.ratios') || '{}',
  )
  if (Object.keys(custom).length)
    select(
      b,
      'Saved custom ratios',
      ['', ...Object.keys(custom)],
      '',
      (name) => {
        if (!name) return
        ;[p.customW, p.customH] = custom[name]
        p[key] = 'Custom'
        sync()
        framing()
      },
    )
  if (p[key] === 'Custom')
    b.append(
      button('Save custom ratio', () => {
        custom[p.customW + ' × ' + p.customH] = [p.customW, p.customH]
        localStorage.setItem('lumora.ratios', JSON.stringify(custom))
        framing()
      }),
    )
  b.append(
    button('Swap orientation', () => {
      const r = ratio(p)
      p.customW = 1000
      p.customH = Math.round(r * 1000)
      p[key] = 'Custom'
      sync()
      framing()
    }),
  )
  range(b, 'Horizontal crop position', p.x, 0, 1, 0.01, (v) => {
    p.x = v
    save()
  })
  range(b, 'Vertical crop position', p.y, 0, 1, 0.01, (v) => {
    p.y = v
    save()
  })
  select(
    b,
    'Anamorphic de-squeeze',
    ['1', '1.33', '1.5', '1.8', '2'],
    String(p.squeeze),
    (v) => {
      p.squeeze = +v
      save()
    },
  )
  toggle(b, 'Black surround', p.letterbox, (v) => {
    p.letterbox = v
    if (v) p.outside = false
    sync()
    framing()
  })
  toggle(b, 'Dim outside-frame preview', p.outside, (v) => {
    p.outside = v
    if (v) p.letterbox = false
    sync()
    framing()
  })
  toggle(b, 'Keep uncropped original', p.original, (v) => {
    p.original = v
    save()
  })
}
function applySuggested(changeRatio: boolean) {
  if (!report) return
  const { ratio: recommended, ...settings } = report.suggested
  Object.assign(p.grade, settings, { profile: report.profile })
  if (changeRatio)
    p[isVideo(p.mode) ? 'videoRatio' : 'photoRatio'] = recommended
  sync()
}
function aiSettings(b: HTMLElement) {
  b.append(el('h3', 'AI Compose'))
  toggle(b, 'Composition assistant', p.compose, (v) => {
    p.compose = v
    resetAI()
    sync()
  })
  select(b, 'Priority', ['Compose', 'Quality', 'Balanced'], p.priority, (v) => {
    p.priority = v
    sync()
  })
  toggle(b, 'Recognize objects · download model', p.objects, async (v) => {
    p.objects = v
    save()
    if (v) await prepareModels()
    else {
      objects = []
      if (!portraitReady && !modelBusy) {
        model?.dispose()
        objReady = false
        modelStatus = 'Disabled'
      }
    }
  })
  const status = el('small', modelStatus)
  status.dataset.modelStatus = ''
  b.append(status)
  for (const [key, label] of [
    ['explain', 'Composition explanations'],
    ['score', 'Guidance score'],
    ['autoGrade', 'Apply recommended color and exposure'],
    ['autoZoom', 'Automatic zoom'],
    ['autoCapture', 'Automatic shutter when aligned'],
    ['battery', 'Battery saver'],
  ] as const)
    toggle(b, label, p[key], (v) => {
      p[key] = v
      save()
    })
  range(b, 'Auto shutter threshold', p.threshold, 55, 99, 1, (v) => {
    p.threshold = v
    save()
  })
  if (report)
    b.append(
      button('Apply recommended exposure, grade and framing', () =>
        applySuggested(true),
      ),
    )
  if (report)
    b.append(
      button('Apply recommended profile · ' + report.profile, () => {
        p.grade.profile = report.profile
        save()
        say('Applied ' + p.grade.profile)
      }),
    )
}
function sanitizeGrade(input: Record<string, unknown>) {
  const next = { ...baseGrade }
  if (input.profile && Object.hasOwn(profiles, String(input.profile)))
    next.profile = String(input.profile)
  for (const [key, , min, max] of adjustments) {
    const value = input[key]
    if (typeof value === 'number' && Number.isFinite(value))
      Object.assign(next, { [key]: clamp(value, min, max) })
  }
  return next
}
function grades() {
  const b = panel('Color studio')
  toggle(b, 'Preview before grading', compareGrade, (v) => {
    compareGrade = v
  })
  const fav: string[] = JSON.parse(
    localStorage.getItem('lumora.favoriteLooks') || '[]',
  )
  select(
    b,
    'Profile',
    [...new Set([...fav, ...Object.keys(profiles)])],
    p.grade.profile,
    (v) => {
      p.grade.profile = v
      save()
      grades()
    },
  )
  b.append(
    button(
      fav.includes(p.grade.profile) ? 'Remove favorite' : 'Favorite profile',
      () => {
        const n = fav.includes(p.grade.profile)
          ? fav.filter((x) => x !== p.grade.profile)
          : [p.grade.profile, ...fav]
        localStorage.setItem('lumora.favoriteLooks', JSON.stringify(n))
        grades()
      },
    ),
  )
  if (report)
    b.append(
      button('Apply ' + report.profile, () => {
        p.grade.profile = report.profile
        save()
        grades()
      }),
    )
  for (const [k, label, min, max] of adjustments) {
    if (
      !preview.gl &&
      [
        'grain',
        'vignette',
        'sharpness',
        'bloom',
        'denoise',
        'chromaNoise',
        'clarity',
        'texture',
        'halation',
      ].includes(k)
    )
      continue
    range(b, label, Number(p.grade[k]), min, max, 0.01, (v) => {
      Object.assign(p.grade, { [k]: v })
      save()
    })
  }
  file(b, 'Import .cube LUT', '.cube', async (f) => {
    const text = await f.text()
    externalCube = parseCube(text)
    try {
      localStorage.setItem('lumora.lut', text)
    } catch {
      say('LUT loaded for this session')
    }
  })
  file(b, 'Import profile', '.json', async (f) => {
    p.grade = sanitizeGrade(JSON.parse(await f.text()))
    save()
    grades()
  })
  b.append(
    button('Export profile', () =>
      download(JSON.stringify(p.grade), 'Lumora-profile.json'),
    ),
    button('Reset grade', () => {
      externalCube = undefined
      localStorage.removeItem('lumora.lut')
      p.grade = { ...baseGrade }
      save()
      grades()
    }),
  )
}
async function switchMode(mode: string) {
  if (busy || record) return
  p.mode = mode
  if (mode === 'Macro assist') p.monitor = 'Focus peaking'
  sync()
  sheet.close()
  resetAI()
  if (mode === 'Portrait' || (mode === 'Cinematic video' && p.cinemaBlur))
    await prepareModels()
  if (mode === 'Studio' || mode === 'Pro Photo' || mode === 'Pro Video') setup()
}
async function finishPano() {
  const c = pano.stitch(),
    blob = await blobOf(c, p.format, p.quality)
  await put({
    blob,
    name: filename(blob),
    thumb: await blobOf(thumbnail(c)),
    date: Date.now(),
    album: p.session,
    meta: {
      mode: 'Panorama',
      width: c.width,
      height: c.height,
      frames: pano.frames.length,
    },
  })
  pano = new Panorama()
  await latest()
  sheet.close()
  say('Panorama saved')
}
function modePanel() {
  if (record) {
    const b = panel('Clip controls')
    b.append(
      button(record.pausedNow ? 'Resume' : 'Pause', () => {
        record!.pause()
        modePanel()
      }),
      button('Add clip marker', () => {
        record!.markers.push(record!.elapsed)
        say('Marker saved')
      }),
      button('Finish recording', async () => {
        sheet.close()
        await finish()
      }),
    )
    return
  }
  const b = panel('Camera mode')
  if (p.mode === 'Panorama' && pano.frames.length) {
    b.append(
      button('Finish panorama', finishPano),
      button('Discard panorama frames', () => {
        if (confirm('Discard the unsaved panorama?')) {
          pano = new Panorama()
          modePanel()
        }
      }),
    )
  }
  choices(b, modes, p.mode, switchMode)
  b.append(
    el(
      'p',
      'Night uses aligned frame stacking. Long exposure averages frames. Light trails retain the brightest pixels. HDR fusion requires hardware exposure compensation. Document detects a bright page and corrects perspective when it finds a usable outline.',
    ),
  )
}
function manual(b: HTMLElement) {
  b.append(el('h3', 'Camera hardware'))
  const caps = cam.caps,
    actual = cam.actual as Record<string, any>
  for (const [key, label] of Object.entries({
    exposureMode: 'Exposure mode',
    focusMode: 'Focus mode',
    whiteBalanceMode: 'White balance mode',
    exposureCompensation: 'Exposure compensation (EV)',
    exposureTime: 'Exposure duration (camera units)',
    iso: 'ISO',
    focusDistance: 'Focus distance',
    colorTemperature: 'Color temperature (K)',
    brightness: 'Hardware brightness',
    contrast: 'Hardware contrast',
    saturation: 'Hardware saturation',
    sharpness: 'Hardware sharpness',
  })) {
    const c = caps[key]
    if (Array.isArray(c) && c.length) {
      select(b, label, c.map(String), String(actual[key]), (v) =>
        cam.set(key, v),
      )
    } else if (c && typeof c === 'object' && 'min' in c && c.max > c.min) {
      const i = range(
        b,
        label,
        Number(actual[key] ?? c.min),
        c.min,
        c.max,
        c.step || (c.max - c.min) / 100,
        () => {},
      )
      i.onchange = safe(() => cam.set(key, +i.value))
    } else {
      const row = el('div')
      row.className = 'rowline'
      row.append(el('span', label), el('small', 'Unavailable'))
      b.append(row)
    }
  }
}
function studio(b: HTMLElement) {
  b.append(el('h3', 'Studio session'))
  entry(b, 'Album / session', p.session, (v) => {
    p.session = v
    save()
  })
  file(b, 'Load reference overlay', 'image/*', (f) => {
    if (refURL) URL.revokeObjectURL(refURL)
    refURL = URL.createObjectURL(f)
    const img = $<HTMLImageElement>('reference')
    img.src = refURL
    img.hidden = false
  })
  b.append(
    button('Hide reference', () => ($('reference').hidden = true)),
    button('Calibrate from center gray card', () => {
      if (!cam.stream) throw Error('Open camera first')
      const c = surface(16, 16),
        ctx = c.getContext('2d')!,
        rc = crop(v.videoWidth, v.videoHeight, 1, 6)
      ctx.drawImage(v, rc.x, rc.y, rc.w, rc.h, 0, 0, 16, 16)
      const d = ctx.getImageData(0, 0, 16, 16).data,
        means = [0, 0, 0]
      for (let i = 0; i < d.length; i += 4)
        for (let j = 0; j < 3; j++) means[j] += d[i + j] / 256
      const avg = means.reduce((a, b) => a + b) / 3
      ;[p.grade.red, p.grade.green, p.grade.blue] = means.map((v) =>
        clamp(avg / Math.max(1, v), 0.5, 1.5),
      )
      save()
      say('Applied gray-card RGB gains')
    }),
  )
  const key = 'lumora.session.' + p.session
  b.append(
    button('Save session setup', () => {
      localStorage.setItem(
        'lumora.session.' + p.session,
        JSON.stringify({
          grade: p.grade,
          photoRatio: p.photoRatio,
          grid: p.grid,
          x: p.x,
          y: p.y,
        }),
      )
      say('Session setup saved')
    }),
    button('Recall session setup', () => {
      const s = localStorage.getItem('lumora.session.' + p.session)
      if (!s) throw Error('No saved setup for this session')
      Object.assign(p, JSON.parse(s))
      sync()
      setup()
    }),
  )
}
function setup() {
  const b = panel('Camera settings')
  b.append(
    button('Camera modes', modePanel),
    button('Zoom dial', zoomPanel),
    button('Framing', framing),
    button('Color studio', grades),
    button('Monitoring', gridPanel),
  )
  select(b, 'Shutter timer', ['0', '3', '5', '10'], String(p.seconds), (v) => {
    p.seconds = +v
    save()
  })
  range(b, 'Stack duration (seconds)', p.stack, 0.5, 8, 0.5, (v) => {
    p.stack = v
    save()
  })
  if (p.mode === 'Portrait') {
    range(b, 'Software portrait blur', p.blur, 1, 20, 1, (v) => {
      p.blur = v
      save()
    })
    select(b, 'Background', ['Blur', 'Black', 'Image'], p.background, (v) => {
      p.background = v
      save()
    })
    file(b, 'Background image', 'image/*', async (f) => {
      const u = URL.createObjectURL(f)
      try {
        const im = new Image()
        im.src = u
        await im.decode()
        background = im
        p.background = 'Image'
        save()
      } finally {
        URL.revokeObjectURL(u)
      }
    })
    b.append(
      el(
        'small',
        'Segmentation and background processing run on capture. ' + modelStatus,
      ),
    )
  }
  const cams = cam.devices.filter((d) => d.kind === 'videoinput')
  if (cams.length)
    select(
      b,
      'Camera',
      cams.map((d) => d.deviceId),
      cam.actual.deviceId || '',
      async (v) => {
        p.device = v
        save()
        await start()
        setup()
      },
      cams.map((d, i) => d.label || 'Camera ' + (i + 1)),
    )
  if (cam.flashModes.length)
    select(b, 'Still flash', cam.flashModes, cam.flashMode, (v) => {
      cam.flashMode = v
    })
  if (preview.gl && cam.actual.deviceId) {
    const id = cam.actual.deviceId
    b.append(el('h3', 'Lens calibration'))
    file(b, 'Load measured calibration', '.json', async (f) => {
      const values = JSON.parse(await f.text())
      const c = [values.k1, values.k2, values.redRadial, values.blueRadial]
      if (
        c.some(
          (v) =>
            typeof v !== 'number' || !Number.isFinite(v) || Math.abs(v) > 2,
        )
      )
        throw Error(
          'Expected finite k1, k2, redRadial and blueRadial coefficients in normalized image coordinates',
        )
      calibration[id] = c as [number, number, number, number]
      localStorage.setItem('lumora.calibration', JSON.stringify(calibration))
      say('Calibration applied to this camera')
    })
    if (calibration[id])
      b.append(
        button('Clear camera calibration', () => {
          delete calibration[id]
          localStorage.setItem(
            'lumora.calibration',
            JSON.stringify(calibration),
          )
          setup()
        }),
      )
  }
  manual(b)
  videoSettings(b)
  aiSettings(b)
  studio(b)
}
function videoSettings(b: HTMLElement) {
  b.append(el('h3', 'Video capture'))
  select(
    b,
    'Requested short edge',
    ['480', '720', '1080', '1440', '2160', '4320'],
    String(p.resolution),
    (v) => {
      p.resolution = +v
      save()
    },
    ['480p', '720p', '1080p', '1440p', '4K', 'Highest available'],
  )
  select(
    b,
    'Requested source fps',
    ['24', '25', '30', '48', '50', '60', '120', '240'],
    String(p.fps),
    (v) => {
      p.fps = +v
      save()
    },
  )
  range(b, 'Target bitrate (Mbps)', p.bitrate, 1, 75, 1, (v) => {
    p.bitrate = v
    save()
  })
  toggle(b, 'Record microphone', p.mic, (v) => {
    p.mic = v
    save()
  })
  const m = cam.devices.filter((d) => d.kind === 'audioinput')
  if (m.length)
    select(
      b,
      'Microphone',
      ['', ...m.map((d) => d.deviceId)],
      p.micId,
      (v) => {
        p.micId = v
        save()
      },
      ['Default', ...m.map((d, i) => d.label || 'Microphone ' + (i + 1))],
    )
  entry(
    b,
    'Output short edge (0 = requested)',
    String(p.outputEdge),
    (v) => {
      p.outputEdge = clamp(Math.round(+v || 0), 0, 4320)
      save()
    },
    'number',
  )
  select(b, 'Recording format', ['Auto', ...formats()], p.encoder, (v) => {
    p.encoder = v
    save()
  })
  range(b, 'Digital stabilization', p.stabilize, 0, 1, 0.05, (v) => {
    p.stabilize = v
    save()
  })
  toggle(
    b,
    'Cinematic video · software background blur',
    p.cinemaBlur,
    async (v) => {
      p.cinemaBlur = v
      save()
      if (v && p.mode === 'Cinematic video') await prepareModels()
    },
  )
  toggle(b, 'Bake color grade into video', p.videoGrade, (v) => {
    p.videoGrade = v
    save()
  })
  range(b, 'Time-lapse interval (seconds)', p.interval, 1, 60, 1, (v) => {
    p.interval = v
    save()
  })
  if (page === 'camera')
    b.append(
      button('Apply source resolution and fps', async () => {
        if (!cam.track) return start()
        try {
          await cam.track.applyConstraints({
            width: { ideal: Math.round((p.resolution * 16) / 9) },
            height: { ideal: p.resolution },
            frameRate: { ideal: p.fps },
          })
          say('Source updated')
        } catch (e) {
          say(e)
        }
      }),
    )
}
let diagnostics: Record<string, unknown> = {}
function remember() {
  if (cam.track)
    diagnostics = {
      source: cam.actual,
      hardware: cam.caps,
      devices: cam.devices.map((d) => ({ kind: d.kind, label: d.label })),
      flashModes: cam.flashModes,
      startupMs: Math.round(cam.startup),
    }
}
async function mine() {
  const b = $('preferences')
  b.replaceChildren()
  b.append(el('h3', 'Capture preferences'))
  select(
    b,
    'Image export format',
    ['image/jpeg', 'image/png', 'image/webp'],
    p.format,
    (v) => {
      p.format = v
      save()
    },
  )
  range(b, 'Image quality', p.quality, 0.5, 1, 0.01, (v) => {
    p.quality = v
    save()
  })
  toggle(b, 'Copy camera EXIF into JPEG', p.metadata, (v) => {
    p.metadata = v
    save()
  })
  toggle(
    b,
    'Include current location in JPEG',
    !!locationFix && p.geo,
    async (v) => {
      p.geo = false
      locationFix = undefined
      if (v) {
        const position = await new Promise<GeolocationPosition>((ok, no) =>
          navigator.geolocation.getCurrentPosition(ok, no, { timeout: 10000 }),
        )
        locationFix = {
          lat: position.coords.latitude,
          lon: position.coords.longitude,
        }
        p.geo = true
      }
      save()
      mine()
    },
  )
  toggle(b, 'Warn about similar captures', p.dedup, (v) => {
    p.dedup = v
    save()
  })
  toggle(b, 'Preserve original', p.original, (v) => {
    p.original = v
    save()
  })
  entry(b, 'Session name', p.session, (v) => {
    p.session = v
    save()
  })
  aiSettings(b)
  videoSettings(b)
  b.append(el('h3', 'Device diagnostics'))
  b.append(
    el(
      'pre',
      JSON.stringify(
        {
          ...diagnostics,
          software: {
            renderer: preview.gl ? 'WebGL 2' : 'Canvas 2D',
            framing: true,
            analysis: 'local pixel analysis',
            objectModel: modelStatus,
            modelLatencyMs: Math.round(modelLatency),
            analysisLatencyMs: Math.round(analysisMs),
            missedPreviewCallbacks: dropped,
            recorderFormats: formats(),
            stillCapture: 'ImageCapture' in window,
            opfs: !!navigator.storage?.getDirectory,
          },
          standalone: matchMedia('(display-mode: standalone)').matches,
        },
        null,
        2,
      ),
    ),
  )
  b.append(el('h3', 'Storage & installation'))
  const info = el('p')
  b.append(
    info,
    button('Request persistent storage', async () => {
      say(
        (await navigator.storage?.persist?.())
          ? 'Persistent storage granted'
          : 'Browser manages storage retention',
      )
    }),
    el(
      'p',
      'Open in Safari, tap Share, then Add to Home Screen and Add. Media stays in this browser. Export important photos and clips to Photos or Files before clearing website data.',
    ),
  )
  if (typeof navigator.storage?.getDirectory === 'function')
    b.append(
      button('Recover interrupted clips', async () => {
        const n = await recoverClips()
        await latest()
        say(n + ' recoverable clip(s) found')
      }),
    )
  const s = await storage()
  info.textContent = s?.quota
    ? 'Using ' +
      ((s.usage || 0) / 1e6).toFixed(1) +
      ' MB of ' +
      (s.quota / 1e6).toFixed(0) +
      ' MB estimated storage.'
    : 'Storage estimate unavailable.'
  if (update?.waiting)
    b.append(
      button('Install app update', () => {
        if (!record) update?.waiting?.postMessage('activate')
      }),
    )
}
async function navigate(dest: string) {
  if (record || busy) {
    say('Finish the capture first')
    return
  }
  if (page === 'camera' && dest !== 'camera') {
    remember()
    stop()
  }
  if (dest !== 'gallery') release()
  page = dest
  for (const name of ['camera', 'gallery', 'mine'])
    $(name).hidden = name !== dest
  document
    .querySelectorAll<HTMLElement>('[data-page]')
    .forEach((b) => b.classList.toggle('selected', b.dataset.page === dest))
  if (sheet.open) sheet.close()
  if (dest === 'gallery') await gallery(p)
  else if (dest === 'mine') await mine()
  else if (permitted && !cam.stream) await start()
}
iconize()
try {
  const t = localStorage.getItem('lumora.lut')
  if (t) externalCube = parseCube(t)
} catch {}
for (let i = 0; i < 38; i++) {
  const dot = el('i')
  dot.style.left = ((i * 37.3) % 99) + '%'
  dot.style.top = ((i * 19.7) % 96) + '%'
  dot.style.animationDelay = -(i % 8) / 8 + 's'
  dot.style.background = ['#fff', '#76e5ef', '#c3d7ff', '#b7a5ff'][i % 4]
  $('particles').append(dot)
}
run('start', start)
run('setup', () => (record ? modePanel() : setup()))
run('tools', gridPanel)
run('framing', () => (record ? modePanel() : framing()))
run('grade', grades)
run('mode', modePanel)
run('shutter', capture)
run('compose', () => {
  p.compose = !p.compose
  sync()
  resetAI()
  if (p.compose && !cam.stream) return start()
})
run('torch', async () => {
  await cam.set('torch', !(cam.actual as any).torch)
  $('torch').classList.toggle('on', Boolean((cam.actual as any).torch))
})
run('flip', async () => {
  if (busy || record) return
  const cams = cam.devices.filter((d) => d.kind === 'videoinput')
  if (!cams.length) return start()
  if (cams.length === 1) {
    say('This browser exposes one camera')
    return
  }
  const i = cams.findIndex((d) => d.deviceId === cam.actual.deviceId)
  p.device = cams[(i + 1) % cams.length].deviceId
  p.zoom = 1
  save()
  await start()
})
$('files').onchange = safe(async () => {
  const i = $<HTMLInputElement>('files')
  if (i.files) await importMedia(i.files, p)
  i.value = ''
})
run('import', () => $('files').click())
document
  .querySelectorAll<HTMLElement>('[data-page]')
  .forEach((b) => (b.onclick = safe(() => navigate(b.dataset.page!))))
let gesture = 0,
  gestureZoom = 1,
  downX = 0,
  downY = 0,
  lastGesture = 0
finder.addEventListener(
  'touchstart',
  (e) => {
    if (e.touches.length === 2) {
      gesture = Math.hypot(
        e.touches[0].clientX - e.touches[1].clientX,
        e.touches[0].clientY - e.touches[1].clientY,
      )
      gestureZoom = p.zoom
    } else {
      downX = e.touches[0].clientX
      downY = e.touches[0].clientY
    }
  },
  { passive: true },
)
finder.addEventListener(
  'touchmove',
  (e) => {
    if (gesture && e.touches.length === 2) {
      e.preventDefault()
      if (performance.now() - lastGesture < 100) return
      lastGesture = performance.now()
      const d = Math.hypot(
        e.touches[0].clientX - e.touches[1].clientX,
        e.touches[0].clientY - e.touches[1].clientY,
      )
      safe(() => setZoom((gestureZoom * d) / gesture))()
    }
  },
  { passive: false },
)
finder.addEventListener('touchend', () => (gesture = 0))
finder.addEventListener('click', (e) => {
  if (
    !cam.stream ||
    (e.target as HTMLElement).closest('button') ||
    performance.now() - lastGesture < 250
  )
    return
  const r = finder.getBoundingClientRect()
  point = {
    x: clamp((e.clientX - r.left) / r.width),
    y: clamp((e.clientY - r.top) / r.height),
  }
  if (!p.compose) {
    if ('pointsOfInterest' in cam.caps) {
      const f = frame(),
        rc = crop(
          v.videoWidth,
          v.videoHeight,
          f.ratio,
          f.zoom,
          f.x,
          f.y,
          f.squeeze,
        )
      safe(() =>
        cam.track!.applyConstraints({
          advanced: [
            {
              pointsOfInterest: [
                {
                  x: (rc.x + point!.x * rc.w) / v.videoWidth,
                  y: (rc.y + point!.y * rc.h) / v.videoHeight,
                },
              ],
            } as MediaTrackConstraintSet,
          ],
        }),
      )()
    }
    return
  }
  framed = false
  aligned = 0
  autoReady = true
})
$('zooms').ondblclick = zoomPanel
window.addEventListener('deviceorientation', (e) => {
  if (e.gamma !== null) {
    horizon = e.gamma
    if (p.grid === 'Horizon') drawGuides()
  }
})
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    if (record) safe(finish)()
    stop()
  } else if (permitted && page === 'camera') safe(start)()
})
window.addEventListener('pagehide', () => {
  if (record) safe(finish)()
  stop()
})
window.addEventListener('pageshow', () => {
  if (permitted && !cam.stream && page === 'camera') safe(start)()
})
window.addEventListener('resize', sync)
setInterval(() => {
  if (
    cam.stream &&
    !document.hidden &&
    page === 'camera' &&
    !starting &&
    !busy &&
    performance.now() - lastPreview > 6000
  ) {
    if (++stalled >= 2) {
      if (recoveries++ < 2) safe(interrupt)()
      else {
        if (record) safe(finish)()
        stop()
        $('failure').textContent =
          'Preview interrupted. Tap Enable camera to reconnect.'
      }
    }
  } else stalled = 0
}, 2000)
document.addEventListener('keydown', (e) => {
  if (
    e.code === 'Space' &&
    !sheet.open &&
    page === 'camera' &&
    !(e.target as Element).closest('button,input,select')
  ) {
    e.preventDefault()
    safe(capture)()
  }
})
if ('serviceWorker' in navigator && import.meta.env.PROD) {
  navigator.serviceWorker
    .register('./sw.js')
    .then((reg) => {
      update = reg
      reg.addEventListener('updatefound', () => {
        reg.installing?.addEventListener('statechange', () => {
          if (reg.waiting && navigator.serviceWorker.controller)
            say('Update ready in Mine')
        })
      })
    })
    .catch(say)
  let active = !!navigator.serviceWorker.controller
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (active && !record && !busy) location.reload()
    active = true
  })
}
sheet.addEventListener('close', () => (compareGrade = false))
sync()
resetAI()
safe(latest)()
if (navigator.permissions)
  navigator.permissions
    .query({ name: 'camera' as PermissionName })
    .then((r) => {
      if (r.state === 'granted') safe(start)()
    })
    .catch(() => {})
