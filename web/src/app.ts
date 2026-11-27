import {
  lenses,
  photoLooks,
  detailEfforts,
  suggestedFrames,
  applyCrop,
} from './capture-tools'
import type { DetailWorker } from './capture-enhance'
import { exposurePanel, preferences } from './preferences'
import { ExposureController, Timing } from './exposure'
import { persist } from './core'
import { migrateAsset, write, erase } from './vault'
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
  isPortrait,
  load,
  modes,
  profiles,
  ratio,
  ratios,
  surface,
  type Prefs,
} from './core'
import { Camera, formats } from './camera'
import { Renderer, thumbnail, needsGrading, type Frame } from './render'
import { parseCube, type Cube } from './grade'
import { put } from './store'
import { gallery, importMedia, latest, release } from './gallery'
import { adjustments } from './adjustments'
import { recoverClips } from './spool'
import type { Recorder } from './record'
import { rectify } from './document'
import { Stabilizer, type SubjectRegion } from './motion'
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
const timing = new Timing(),
  exposure = new ExposureController()
const save = () => persist(p)
window.addEventListener('pagehide', () => persist(p, true))
document.addEventListener('visibilitychange', () => {
  if (document.hidden) persist(p, true)
})
window.addEventListener('lumora-storage-error', () =>
  say('Preferences could not be saved'),
)
let page = 'camera',
  busy = false,
  nightRunning = false,
  nightFinish = false,
  starting = false,
  suspended = false,
  permitted = false,
  acquiring: Recorder | undefined,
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
let pickedFrame: ReturnType<typeof suggestedFrames>[number] | undefined,
  stabilizeShot = false
let pickedGeometry = '',
  analysisGeometry = '',
  sentGeometry = '',
  missingSince = 0
function compositionGeometry(f: Frame) {
  return [
    cam.generation,
    v.videoWidth,
    v.videoHeight,
    f.ratio,
    f.zoom,
    f.x,
    f.y,
    f.squeeze,
  ].join(':')
}
function hideSuggestions() {
  pickedFrame = undefined
  pickedGeometry = ''
  $('shotFrames').hidden = $('applyShot').hidden = true
}
let detailWorker: DetailWorker | undefined,
  detailAt = 0,
  detailEnabled = false,
  readingDetail = false
const detailEffort = () => p.autoFillerEffort as keyof typeof detailEfforts
function stopDetail() {
  detailWorker?.close()
  detailWorker = undefined
  detailEnabled = false
  $('detailPreview').hidden = true
}
async function openDetail() {
  const generation = cam.generation
  const { DetailWorker, packInstalled } = await import('./capture-enhance')
  if (
    !(await packInstalled()) ||
    generation !== cam.generation ||
    !cam.stream ||
    p.mode !== 'AI auto filler'
  )
    return
  detailWorker ??= new DetailWorker()
  detailEnabled = true
}
async function detailPreview(f: Frame, now: number) {
  const worker = detailWorker,
    settings = detailEfforts[detailEffort()]
  if (
    !worker ||
    worker.pending ||
    readingDetail ||
    now - detailAt < settings.interval
  )
    return
  detailAt = now
  readingDetail = true
  const gen = cam.generation
  const source = surface(
    Math.max(16, settings.live * Math.min(1, f.ratio)),
    Math.max(16, settings.live * Math.min(1, 1 / f.ratio)),
  )
  const region = crop(
    v.videoWidth,
    v.videoHeight,
    f.ratio,
    f.zoom,
    f.x,
    f.y,
    f.squeeze,
  )
  source
    .getContext('2d')!
    .drawImage(
      v,
      region.x,
      region.y,
      region.w,
      region.h,
      0,
      0,
      source.width,
      source.height,
    )
  try {
    const image = await worker.enhance(source, detailEffort(), true)
    try {
      if (gen !== cam.generation || busy || worker !== detailWorker) return
      const view = $('detailPreview'),
        canvas = view.querySelector('canvas')!
      canvas.width = image.width
      canvas.height = image.height
      canvas.getContext('2d')!.drawImage(image, 0, 0)
      view.hidden = false
    } finally {
      image.close()
    }
  } catch {
    if (worker === detailWorker) stopDetail()
  } finally {
    readingDetail = false
  }
}
function captureGrade(): typeof baseGrade {
  if (compareGrade || (isVideo(p.mode) && !p.videoGrade)) return baseGrade
  if (p.mode === 'Monochrome' || p.mode === 'Document')
    return { ...p.grade, profile: 'High Contrast Monochrome' }
  const look = photoLooks[p.mode]
  return look ? { ...p.grade, ...look } : p.grade
}
const frame = (): Frame =>
  p.mode === 'High-speed original'
    ? {
        ratio: v.videoWidth / v.videoHeight || ratio(p),
        zoom: 1,
        x: 0.5,
        y: 0.5,
        squeeze: 1,
        grade: baseGrade,
      }
    : {
        ratio: p.mode === 'Square portrait' ? 1 : ratio(p),
        zoom: Math.max(1, p.zoom / hw),
        x: p.x,
        y: p.y,
        squeeze: p.squeeze,
        grade: captureGrade(),
        cube: compareGrade ? undefined : externalCube,
        calibration: preview.gl ? calibration[activeCameraId] : undefined,
      }
const run = (id: string, fn: () => unknown) => {
  $(id).onclick = safe(fn)
}
function notify(title: string, sub = '') {
  if (bubble.hidden !== !title) bubble.hidden = !title
  const heading = bubble.querySelector('strong')!,
    caption = bubble.querySelector('small')!
  if (heading.textContent !== title) heading.textContent = title
  if (caption.textContent !== sub) caption.textContent = sub
}
function place(id: string, x: number, y: number) {
  const node = $(id)
  node.style.left = x * 100 + '%'
  node.style.top = y * 100 + '%'
}
function videoGuidance() {
  return isVideo(p.mode) && p.videoGuide && p.intelligence !== 'Off'
}
function semanticTracking() {
  return (
    p.intelligence !== 'Off' &&
    (videoGuidance() ||
      (isVideo(p.mode) &&
        p.mode !== 'High-speed original' &&
        p.stabilize > 0) ||
      p.objects)
  )
}
function resetAI() {
  hideSuggestions()
  stabilizeShot = false
  missingSince = 0
  $('composePositions').hidden = true
  guidedRegion = undefined
  guidedTime = 0
  $('videoGuide').hidden = true
  previousAnalysis = undefined
  lastObjectTime = 0
  analysisGen++
  report = undefined
  objects = []
  point = undefined
  aligned = 0
  framed = false
  manualZoom = false
  autoReady = true
  $('frame').hidden = true
  $('particles').hidden = !p.compose || isVideo(p.mode) || !cam.stream
  notify(
    p.compose && !isVideo(p.mode) && cam.stream ? 'AI is analyzing' : '',
    p.compose && !isVideo(p.mode) ? 'Please hold still' : '',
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
  if (p.intelligence === 'Off') p.compose = false
  document.documentElement.style.setProperty('--vf', String(frame().ratio))
  $('mode').textContent = p.mode
  $('portraitFocus').hidden = !isPortrait(p.mode)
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
    zs = [1, 2, 4]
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
  zooms.append(button('Lenses', zoomPanel))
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
  if (!p.monitors.length && p.monitor === 'Off') {
    $('overlay').hidden = true
    $('scopeStack').hidden = true
  } else $('scopeStack').hidden = false
  drawGuides()
  save()
}
let zoomQueue = Promise.resolve(),
  compareGrade = false
function setZoom(value: number, manual = true) {
  if (manual) {
    manualZoom = true
    hideSuggestions()
  }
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
          Math.max(20, cap?.max || 1),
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
      if (manual) stabilizeShot = false
      p.zoom = p.mode === 'High-speed original' ? hw : Math.max(hw, z)
      qualityWarning =
        z / hw >= 4 ? 'Heavy digital crop reduces captured detail.' : ''
      sync()
      if (qualityWarning && manual) say(qualityWarning)
    })
  return zoomQueue
}
function zoomPanel() {
  const b = panel('Zoom')
  const saved = el('small'),
    buttons = el('div')
  buttons.className = 'chips'
  const camMin = (cam.caps.zoom as { min?: number } | undefined)?.min ?? 1
  for (const [value, label] of lenses) {
    if (value < camMin) continue
    buttons.append(
      button(label + ' · ' + value + '×', async () => {
        await setZoom(value)
        saved.textContent = cropQuality()
      }),
    )
  }
  b.append(buttons, saved)
  function cropQuality() {
    const f = frame(),
      area = crop(
        v.videoWidth,
        v.videoHeight,
        f.ratio,
        f.zoom,
        f.x,
        f.y,
        f.squeeze,
      )
    return (
      ((area.w * area.h) / 1e6).toFixed(2) +
      ' MP from the current stream · ' +
      hw.toFixed(2) +
      '× camera · ' +
      f.zoom.toFixed(2) +
      '× digital crop'
    )
  }
  saved.textContent = cropQuality()
  const cameras = cam.devices.filter((d) => d.kind === 'videoinput')
  if (cameras.length > 1)
    select(
      b,
      'Physical camera',
      cameras.map((d) => d.deviceId),
      cam.actual.deviceId || p.device,
      async (id) => {
        p.device = id
        p.hardwareValues = {}
        p.zoom = 1
        save()
        await start()
        zoomPanel()
      },
      cameras.map((d, i) => d.label || 'Camera ' + (i + 1)),
    )
  range(
    b,
    'Effective magnification',
    p.zoom,
    Math.min(1, (cam.caps.zoom as any)?.min || 1),
    Math.max(20, (cam.caps.zoom as any)?.max || 1),
    0.1,
    async (v) => {
      await setZoom(v)
      saved.textContent = cropQuality()
    },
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
  if (suspended || page !== 'camera' || document.hidden || starting || record)
    return
  starting = true
  shutter.disabled = true
  $('failure').textContent = 'Opening camera…'
  try {
    let ok
    try {
      ok = await cam.open(
        p.device,
        p.resolution,
        p.mode === 'Cinematic slow motion' ? Math.max(60, p.fps) : p.fps,
      )
    } catch (e) {
      if (p.device && (e as Error).name === 'OverconstrainedError') {
        p.device = ''
        ok = await cam.open(
          '',
          p.resolution,
          p.mode === 'Cinematic slow motion' ? Math.max(60, p.fps) : p.fps,
        )
      } else throw e
    }
    if (!ok) return
    sourceRate = cam.actual.frameRate || 30
    activeCameraId = cam.actual.deviceId || ''
    permitted = true
    if (p.device === cam.actual.deviceId)
      for (const [k, val] of Object.entries(p.hardwareValues))
        if (k in cam.caps && k !== 'torch')
          await cam.set(k, val as number).catch(() => {})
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
      semanticTracking() ||
      isPortrait(p.mode) ||
      (p.mode === 'Cinematic video' && p.cinemaBlur)
    )
      safe(() => prepareModels())()
    if (p.mode === 'AI auto filler') void openDetail()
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
  stopDetail()
  pressure = 0
  previewTier = 0
  previewDecision = 0
  lastPaint = 0
  previousCallback = 0
  timing.reset()
  exposure.recommendation = undefined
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
  if (
    p.intelligence !== 'Off' &&
    isPortrait(p.mode) &&
    !portraitReady &&
    cam.stream &&
    !sheet.open
  )
    notify('Preparing portrait', s)
  document
    .querySelectorAll('[data-model-status]')
    .forEach((n) => (n.textContent = s))
}
async function prepareModels() {
  if (modelBusy || p.intelligence === 'Off') return
  modelBusy = true
  const attempt = ++modelAttempt
  try {
    modelStatus = 'Loading vision runtime and model assets…'
    model = await import('./models')
    if (attempt !== modelAttempt || suspended) return
    if (semanticTracking() && !objReady && p.intelligence !== 'Lite') {
      await model.models('objects', modelProgress, false)
      if (attempt !== modelAttempt || suspended) return
      objReady = true
    }
    if (
      (isPortrait(p.mode) || (p.mode === 'Cinematic video' && p.cinemaBlur)) &&
      !portraitReady
    ) {
      await model.models('portrait', modelProgress)
      if (attempt !== modelAttempt || suspended) return
      portraitReady = true
    }
    modelProgress('Ready · ' + model.backend())
  } catch (e) {
    if (attempt !== modelAttempt || suspended) return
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
        const budget = 1000 / Math.min(60, sourceRate)
        if (previousCallback && lastCounter) {
          const over = Math.max(
            0,
            (now - previousCallback) / budget - 1,
            m.presentedFrames - lastCounter - 1,
          )
          pressure = pressure * 0.92 + 0.08 * Math.min(5, over)
        }
        previousCallback = now
        timing.add(m.mediaTime, m.presentedFrames, now)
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
const visionFrame = surface(1, 1),
  visionContext = visionFrame.getContext('2d')!
let activeCameraId = '',
  sourceRate = 30,
  pressure = 0,
  previousCallback = 0,
  guidedRegion: SubjectRegion | undefined,
  sampleRegion: { x: number; y: number; w: number; h: number } | undefined,
  objectRegion: typeof sampleRegion,
  guidedTime = 0,
  previousAnalysis: Uint8ClampedArray | undefined,
  classified = 0,
  lastObjectTime = 0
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
  if (
    p.intelligence === 'Off' ||
    p.mode !== 'Cinematic video' ||
    !p.cinemaBlur ||
    !portraitReady ||
    !model
  )
    return v
  if (
    !maskPending &&
    now - maskAt > Math.max(record ? 800 : 400, modelLatency * 6) &&
    !model.backend().includes('main thread')
  ) {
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
let previewTier = 0,
  previewDecision = 0,
  lastPaint = 0,
  lastSurround = 0,
  lastFinderRatio = 0
function previewBudget(now: number) {
  if (p.performanceMode === 'Full preview') return 0
  if (p.performanceMode === 'Smooth') return 2
  if (now - previewDecision >= 1000) {
    previewDecision = now
    if (pressure > 0.36) previewTier = Math.min(2, previewTier + 1)
    else if (pressure < 0.1) previewTier = Math.max(0, previewTier - 1)
  }
  return previewTier
}
function tick(now: number) {
  if (!cam.stream || !v.videoWidth) return
  lastPreview = now
  const f = frame()
  if (record && output) f.ratio = output.canvas.width / output.canvas.height
  if (
    (record || p.mode === 'High-speed original') &&
    lastFinderRatio !== f.ratio
  ) {
    lastFinderRatio = f.ratio
    document.documentElement.style.setProperty('--vf', String(f.ratio))
  }
  if (isVideo(p.mode) && p.mode !== 'High-speed original' && p.stabilize) {
    stabilizer.sample(
      v,
      now,
      p.stabilize,
      pressure,
      now - guidedTime < 1800 ? guidedRegion : undefined,
    )
    f.zoom *= 1 + 0.22 * p.stabilize
    const rc = crop(
      v.videoWidth,
      v.videoHeight,
      f.ratio,
      f.zoom,
      f.x,
      f.y,
      f.squeeze,
    )
    f.x = clamp(f.x + stabilizer.x / Math.max(0.01, 1 - rc.w / v.videoWidth))
    f.y = clamp(f.y + stabilizer.y / Math.max(0.01, 1 - rc.h / v.videoHeight))
  } else if (stabilizer.worker) stabilizer.reset()
  try {
    const tier = previewBudget(now)
    if (
      detailEnabled &&
      p.autoFillerLive &&
      !busy &&
      !sheet.open &&
      tier < 2 &&
      !p.battery
    )
      void detailPreview(f, now)
    else if (tier >= 2 || busy || !p.autoFillerLive)
      $('detailPreview').hidden = true
    const liveSource = cinematicSource(now)
    const direct = liveSource === v && f.squeeze === 1 && !needsGrading(f)
    if (finder.classList.contains('direct') !== direct)
      finder.classList.toggle('direct', direct)
    if (direct) {
      const region = crop(
        v.videoWidth,
        v.videoHeight,
        f.ratio,
        f.zoom,
        f.x,
        f.y,
      )
      const wr = v.videoWidth / region.w,
        hr = v.videoHeight / region.h
      const style =
        'width:' +
        wr * 100 +
        '%;height:' +
        hr * 100 +
        '%;left:' +
        (-region.x / region.w) * 100 +
        '%;top:' +
        (-region.y / region.h) * 100 +
        '%;object-fit:fill'
      if (v.dataset.crop !== style) {
        v.style.cssText = style
        v.dataset.crop = style
      }
    } else {
      if (v.dataset.crop) {
        v.style.cssText = ''
        delete v.dataset.crop
      }
      const paintRate = [60, 30, 24][tier]
      if (now - lastPaint >= 1000 / paintRate - 2 || !lastPaint) {
        lastPaint = now
        const edge = [1280, 860, 620][tier]
        const width = Math.min(
          v.videoWidth,
          preview.gl ? edge : 520,
          Math.round(
            finder.clientWidth *
              Math.min(devicePixelRatio, tier === 0 ? 2 : 1.5),
          ),
          Math.floor(edge * f.ratio),
        )
        preview.draw(
          liveSource,
          v.videoWidth,
          v.videoHeight,
          f,
          width,
          width / f.ratio,
        )
      }
    }
    if (p.outside && now - lastSurround > 100) {
      lastSurround = now
      const height = Math.round((160 * v.videoHeight) / v.videoWidth)
      if (outside.width !== 160) outside.width = 160
      if (outside.height !== height) outside.height = height
      outside.getContext('2d')!.drawImage(v, 0, 0, 160, height)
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
      if (record.needsFrame(now, v.currentTime)) {
        output.draw(
          liveSource,
          v.videoWidth,
          v.videoHeight,
          f,
          output.canvas.width,
          output.canvas.height,
        )
        record.frame(now)
        record.live?.frame(output.canvas, v.currentTime, record.pausedNow)
      }
      if (now - recordInfo > 250) {
        recordInfo = now
        $('rec').textContent =
          (record.pausedNow ? 'Ⅱ ' : '● ') +
          new Date(Math.max(0, record.elapsed) * 1000)
            .toISOString()
            .slice(14, 19) +
          record.level() +
          (record.live
            ? record.live.error
              ? ' · derivative unavailable'
              : ' · synthesized ' + record.live.generated
            : '')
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
    const fastCompose = p.compose && !isVideo(p.mode) && !busy && !sheet.open
    if (fastCompose) {
      const key = compositionGeometry(f)
      if (key !== analysisGeometry) {
        if (analysisGeometry) {
          analysisGen++
          hideSuggestions()
          $('composePositions').hidden = true
          previousAnalysis = undefined
          aligned = 0
          framed = false
        }
        analysisAt = 0
        analysisGeometry = key
      }
    }
    const interval = fastCompose
      ? Math.max(
          82,
          (p.battery || p.intelligence === 'Lite' ? 130 : 90) *
            (1 + Math.min(2, pressure)),
          analysisMs * 2,
        )
      : Math.max(
          p.battery || p.intelligence === 'Lite' ? 900 : 240,
          (record ? 450 : 240) * (1 + Math.min(4, pressure)),
          analysisMs * 2,
        )
    if (
      ((p.intelligence !== 'Off' &&
        (videoGuidance() ||
          (isVideo(p.mode) && p.stabilize > 0) ||
          fastCompose ||
          p.mode === 'Night' ||
          p.ae !== 'Guidance' ||
          ['Professional', 'Maximum'].includes(p.intelligence) ||
          (sheet.querySelector('h2')?.textContent === 'Exposure intelligence' &&
            sheet.open))) ||
        p.monitors.length ||
        p.monitor !== 'Off') &&
      !pending &&
      !document.hidden &&
      now - analysisAt > interval
    ) {
      analysisAt = now
      const edge = fastCompose
        ? pressure > 0.7
          ? 80
          : 112
        : p.battery || pressure > 1
          ? 96
          : 144
      const aw = Math.max(16, Math.round(edge * Math.min(1, f.ratio))),
        ah = Math.max(16, Math.round(edge * Math.min(1, 1 / f.ratio)))
      if (an.width !== aw) an.width = aw
      if (an.height !== ah) an.height = ah
      const region = crop(
        v.videoWidth,
        v.videoHeight,
        f.ratio,
        f.zoom,
        f.x,
        f.y,
        f.squeeze,
      )
      ac.drawImage(
        v,
        region.x,
        region.y,
        region.w,
        region.h,
        0,
        0,
        an.width,
        an.height,
      )
      sampleRegion = {
        x: region.x / v.videoWidth,
        y: region.y / v.videoHeight,
        w: region.w / v.videoWidth,
        h: region.h / v.videoHeight,
      }
      const im = ac.getImageData(0, 0, an.width, an.height)
      const scanChanges = objReady && semanticTracking()
      let delta = 0,
        samples = 0
      if (scanChanges && previousAnalysis?.length === im.data.length)
        for (let i = 1; i < im.data.length; i += 64) {
          delta += Math.abs(im.data[i] - previousAnalysis[i])
          samples++
        }
      const changed = !samples || delta / samples > 4
      if (scanChanges) previousAnalysis = im.data.slice()
      if (now - lastObjectTime > Math.max(3500, modelLatency * 6)) {
        objects = []
        sceneClass = ''
      }
      if (
        (p.compose ||
          videoGuidance() ||
          (isVideo(p.mode) && p.stabilize > 0)) &&
        p.intelligence !== 'Off' &&
        p.intelligence !== 'Lite' &&
        semanticTracking() &&
        objReady &&
        model &&
        !detecting &&
        !model.backend().includes('main thread') &&
        (tier < 2 || now - inferred > 6000) &&
        (changed || now - inferred > 4500) &&
        now - inferred > Math.max(800 * (1 + pressure), modelLatency * 5)
      ) {
        const tm = performance.now(),
          gen = analysisGen
        detecting = true
        inferred = now
        const edge = pressure > 1 ? 224 : 320
        const width = Math.round(edge * Math.min(1, f.ratio)),
          height = Math.round(edge * Math.min(1, 1 / f.ratio))
        if (visionFrame.width !== width) visionFrame.width = width
        if (visionFrame.height !== height) visionFrame.height = height
        visionContext.drawImage(
          v,
          region.x,
          region.y,
          region.w,
          region.h,
          0,
          0,
          width,
          height,
        )
        const detectionCrop = sampleRegion
        const classify =
          !classified || now - classified > Math.max(3000, modelLatency * 10)
        if (classify) classified = now
        model
          .detect(visionFrame, classify)
          .then((data) => {
            if (gen === analysisGen) {
              objects = data.objects
              lastObjectTime = performance.now()
              objectRegion = detectionCrop
              if (classify) sceneClass = data.scene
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
      const pk = p.peakingColor
      analysisStart = performance.now()
      pending = true
      sentGen = analysisGen
      sentScopes =
        (p.monitors.length > 0 || p.monitor !== 'Off') &&
        now - lastScopes >= 210
      if (sentScopes) lastScopes = now
      sentGeometry = fastCompose ? analysisGeometry : ''
      worker.postMessage(
        {
          fast: fastCompose,
          detectedAt: lastObjectTime,
          generation: analysisGen,
          meter: p.meter,
          pixels: im.data,
          w: an.width,
          h: an.height,
          point,
          sceneClass: semanticTracking() ? sceneClass : '',
          objects:
            semanticTracking() && sampleRegion && objectRegion
              ? objects.map((o) => {
                  const old = objectRegion!,
                    next = sampleRegion!
                  return {
                    ...o,
                    x: clamp((old.x + o.x * old.w - next.x) / next.w),
                    y: clamp((old.y + o.y * old.h - next.y) / next.h),
                    width: (o.width * old.w) / next.w,
                    height: (o.height * old.h) / next.h,
                    area: (o.area * old.w * old.h) / (next.w * next.h),
                  }
                })
              : [],
          priority: p.priority,
          zoom: p.zoom,
          monitors: sentScopes ? [...p.monitors, p.monitor] : [],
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
let sentGen = 0,
  sentScopes = false,
  lastScopes = 0,
  lastExposure = 0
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
  if (
    sentGen !== analysisGen ||
    !cam.stream ||
    (sentGeometry && sentGeometry !== compositionGeometry(frame()))
  )
    return
  if (!busy && !stopPending && performance.now() - lastExposure > 300) {
    lastExposure = performance.now()
    void exposure.update(p, r, cam, timing.metrics.source)
  }
  report = r
  const box = r.targetBox
  if (box?.width && box.height && sampleRegion) {
    const a = sampleRegion
    guidedRegion = {
      x: a.x + r.center.x * a.w,
      y: a.y + r.center.y * a.h,
      width: box.width * a.w,
      height: box.height * a.h,
    }
    guidedTime = performance.now()
  }
  const guide = $('videoGuide'),
    showGuide = videoGuidance() && r.hasSubject
  guide.hidden = !showGuide
  if (showGuide) {
    const marker = guide.querySelector('i')!,
      aim = guide.querySelector('b')!
    marker.style.left = 100 * r.center.x + '%'
    marker.style.top = 100 * r.center.y + '%'
    marker.style.width = clamp(100 * (box?.width || 0.14), 9, 84) + '%'
    marker.style.height = clamp(100 * (box?.height || 0.14), 7, 84) + '%'
    aim.style.left = 100 * r.ax + '%'
    aim.style.top = 100 * r.ay + '%'
    guide.classList.toggle('aligned', r.aligned)
    guide.querySelector('small')!.textContent = r.aligned
      ? 'Hold framing'
      : 'Align subject with crosshair'
  }
  if (sentScopes && (p.monitors.length || p.monitor !== 'Off')) updateScopes(r)
  updateComposition(r, box)
}
function updateScopes(r: any) {
  const scope = $<HTMLCanvasElement>('scope'),
    canvas = $<HTMLCanvasElement>('overlay'),
    cx = canvas.getContext('2d')!
  canvas.hidden = !r.overlay?.length
  if (!canvas.hidden) {
    if (canvas.width !== r.w) canvas.width = r.w
    if (canvas.height !== r.h) canvas.height = r.h
    cx.putImageData(new ImageData(r.overlay, r.w, r.h), 0, 0)
  }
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
      if (!r.bins.length) return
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
      const data =
        name === 'Vectorscope'
          ? r.vectors
          : name === 'RGB parade'
            ? r.parade
            : r.wave
      if (data.length === scope.width * 64 * 4)
        ctx.putImageData(new ImageData(data, scope.width, 64), 0, 0)
    }
  })
}
function updateComposition(
  r: any,
  box: { width?: number; height?: number } | undefined,
) {
  if (
    isVideo(p.mode) ||
    p.intelligence === 'Off' ||
    !p.compose ||
    busy ||
    sheet.open ||
    !sentGeometry
  )
    return
  $('particles').hidden = true
  if (!r.hasSubject) {
    missingSince ||= performance.now()
    if (performance.now() - missingSince < 260 && !$('composePositions').hidden)
      return
    aligned = 0
    autoReady = true
    framed = false
    hideSuggestions()
    $('composePositions').hidden = true
    const text = $('compose').querySelector('span')!
    if (text.textContent) text.textContent = ''
    notify('Looking for a subject', 'Aim at detail or tap a subject')
    return
  }
  missingSince = 0
  const suggestions = stabilizeShot
    ? []
    : suggestedFrames(
        r.center.x,
        r.center.y,
        box?.width || 0,
        box?.height || 0,
        p.zoom,
      )
  const marks = $('shotFrames'),
    apply = $('applyShot')
  marks.hidden = apply.hidden = !suggestions.length
  const label = suggestions.length
    ? 'Use suggested frame · ' + (p.zoom / suggestions[0].size).toFixed(1) + '×'
    : 'Use suggested frame'
  if (apply.textContent !== label) apply.textContent = label
  pickedFrame = suggestions[0]
  pickedGeometry = sentGeometry
  Array.from(marks.querySelectorAll('rect')).forEach((mark, i) => {
    const rect = suggestions[i]
    if (!rect) {
      mark.setAttribute('visibility', 'hidden')
      return
    }
    mark.removeAttribute('visibility')
    mark.setAttribute('width', (rect.size * 100).toFixed(2))
    mark.setAttribute('height', (rect.size * 100).toFixed(2))
    mark.setAttribute(
      'transform',
      'translate(' +
        (rect.left * 100).toFixed(2) +
        ' ' +
        (rect.top * 100).toFixed(2) +
        ')',
    )
  })
  const target = $('target'),
    aim = $('aim')
  target.style.transform =
    'translate(' +
    (r.center.x * 100).toFixed(2) +
    'px,' +
    (r.center.y * 100).toFixed(2) +
    'px)'
  aim.style.transform =
    'translate(' +
    (r.ax * 100).toFixed(2) +
    'px,' +
    (r.ay * 100).toFixed(2) +
    'px)'
  $('composePositions').hidden = false
  if (r.aligned && r.movement < 18) aligned++
  else aligned = Math.max(0, aligned - 1)
  if (aligned >= 2 && !framed) {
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
  const direction = $('compose').querySelector('span')!
  if (direction.textContent !== r.guide) direction.textContent = r.guide
  if (!framed)
    notify(
      'Line up the subject',
      r.guide + (p.score ? ' · ' + r.score + '/100' : ''),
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
async function focusAt(x: number, y: number) {
  const track = cam.track
  if (!track || !('pointsOfInterest' in cam.caps)) return false
  const f = frame(),
    rc = crop(v.videoWidth, v.videoHeight, f.ratio, f.zoom, f.x, f.y, f.squeeze)
  await track.applyConstraints({
    ...track.getConstraints(),
    advanced: [
      {
        ...cam.applied,
        pointsOfInterest: [
          {
            x: (rc.x + x * rc.w) / v.videoWidth,
            y: (rc.y + y * rc.h) / v.videoHeight,
          },
        ],
      } as MediaTrackConstraintSet,
    ],
  })
  return true
}
async function focusPortrait(duringCapture = false) {
  if (!cam.stream || (busy && !duringCapture) || !model || !portraitReady)
    throw Error('Wait for Portrait subject segmentation')
  const generation = cam.generation,
    f = frame(),
    rc = crop(v.videoWidth, v.videoHeight, f.ratio, f.zoom, f.x, f.y, f.squeeze)
  const sample = surface(176, 176 / f.ratio)
  sample
    .getContext('2d')!
    .drawImage(v, rc.x, rc.y, rc.w, rc.h, 0, 0, sample.width, sample.height)
  const mask = await model.mask(sample)
  const { maskTarget } = await import('./portrait-light')
  const target = maskTarget(mask)
  if (generation !== cam.generation) return
  if (!target) throw Error('No portrait subject found')
  place('focusMark', target.x, target.y)
  const mark = $('focusMark')
  mark.hidden = false
  setTimeout(() => (mark.hidden = true), 1400)
  const hardware = await focusAt(target.x, target.y)
  say(
    hardware
      ? 'Subject found · focus point requested'
      : 'Subject found · this browser uses automatic camera focus',
  )
}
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
  if (p.portraitBackdrop) {
    oc.fillStyle = 'rgba(0,0,0,' + p.portraitBackdrop * 0.76 + ')'
    oc.fillRect(0, 0, c.width, c.height)
  }
  const { lightPortrait, maskTarget } = await import('./portrait-light')
  lightPortrait(
    fg,
    maskTarget(m),
    p.portraitLighting,
    p.portraitLightStrength,
    p.portraitWarmth,
  )
  oc.drawImage(fg, 0, 0)
  return out
}
async function shot(
  src?: HTMLCanvasElement,
  captureMeta?: Record<string, unknown>,
) {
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
    r = new Renderer(surface(1, 1), !needsGrading(f))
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
    let c =
      isPortrait(p.mode) && p.intelligence !== 'Off'
        ? await portrait(r.canvas)
        : p.mode === 'Document'
          ? rectify(r.canvas)
          : r.canvas
    let original = s.original
    if (isPortrait(p.mode))
      captureMeta = {
        ...captureMeta,
        portrait: {
          lighting: p.portraitLighting,
          lightStrength: p.portraitLightStrength,
          warmth: p.portraitWarmth,
          blur: p.blur,
          background: p.background,
          square: f.ratio === 1,
        },
      }
    const preserve =
      isPortrait(p.mode) ||
      p.original ||
      p.losslessPhoto ||
      p.mode === 'AI auto filler' ||
      p.mode === 'Through window'
    if (preserve && !original) {
      const full = surface(s.w, s.h)
      full.getContext('2d')!.drawImage(s.image, 0, 0)
      original = await blobOf(full, 'image/png')
    }
    if (p.mode === 'AI auto filler' || p.mode === 'Through window') {
      const tools = await import('./capture-enhance')
      notify(
        p.mode === 'Through window'
          ? 'Reducing window haze'
          : 'Reconstructing detail',
        'Original included',
      )
      try {
        if (p.mode === 'Through window') {
          c = await tools.cleanWindow(c, p.glassStrength)
          captureMeta = {
            ...captureMeta,
            restoration: 'Adaptive single-image glass correction',
          }
        } else if (await tools.packInstalled()) {
          if (detailWorker?.pending) stopDetail()
          c = await tools.enhanceShot(c, detailEffort(), detailWorker)
          captureMeta = {
            ...captureMeta,
            restoration: 'AI reconstructed detail',
            effort: p.autoFillerEffort,
          }
        } else
          captureMeta = {
            ...captureMeta,
            restoration:
              'Install Photo Enhance to reconstruct detail · source retained',
          }
      } catch {
        captureMeta = {
          ...captureMeta,
          restoration: 'Enhancement unavailable · source retained',
        }
      }
      if (gen !== cam.generation) throw Error('Capture interrupted')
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
    let blob = await blobOf(
      c,
      p.losslessPhoto ? 'image/png' : p.format,
      p.quality,
    )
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
      original: preserve ? original : undefined,
      name: filename(blob),
      date: Date.now(),
      album: p.session,
      meta: {
        ...captureMeta,
        losslessEncoding: blob.type === 'image/png',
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
  if (nightRunning) {
    nightFinish = true
    return
  }
  if (busy || !cam.stream) return
  let limitedNight = false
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
      const { Recorder } = await import('./record')
      if (gen !== cam.generation) throw Error('Camera interrupted')
      output = new Renderer(surface(1, 1), !needsGrading(f))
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
        p.mode === 'High-speed original' ? cam.track : undefined,
      )
      try {
        acquiring = next
        next.readTiming = () => timing.metrics
        await next.start()
        if (gen !== cam.generation) {
          if (next.recorder?.state === 'recording') next.recorder.stop()
          throw Error('Camera interrupted')
        }
      } catch (e) {
        acquiring = undefined
        next.cleanup()
        output.destroy()
        output = undefined
        throw e
      }
      acquiring = undefined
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
    if (p.mode === 'Best frame' || p.mode === 'Action') {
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
    if (p.intelligence !== 'Off' && isPortrait(p.mode) && !portraitReady)
      throw Error('Wait for the portrait model or select Photo.')
    if (
      isPortrait(p.mode) &&
      p.portraitFocus === 'Subject assist' &&
      'pointsOfInterest' in cam.caps &&
      model &&
      portraitReady
    ) {
      try {
        await focusPortrait(true)
      } catch {}
    }
    if (
      ['Night', 'Low light', 'Blue hour', 'Tele detail'].includes(p.mode) &&
      typeof OffscreenCanvas !== 'undefined' &&
      typeof createImageBitmap === 'function'
    ) {
      const duration =
        (p.mode === 'Tele detail'
          ? 1.2
          : p.mode === 'Low light'
            ? Math.max(3, p.nightSeconds || 5)
            : p.mode === 'Blue hour'
              ? Math.max(2, p.nightSeconds || 3)
              : p.nightSeconds) ||
        Math.max(3, Math.min(10, Math.round(420 / (report?.lighting || 85))))
      const { captureNight } = await import('./night')
      nightRunning = true
      nightFinish = false
      const result = await captureNight(
        v,
        duration,
        p.frameCount,
        p.mode === 'Tele detail' ? 'Neutral stack' : p.nightStyle,
        () => cam.generation === gen && !document.hidden,
        () => nightFinish,
        notify,
      )
      if (cam.generation !== gen || document.hidden)
        throw Error('Night capture interrupted')
      await shot(result.canvas, {
        night: {
          duration: result.seconds,
          elapsed: result.elapsedSeconds,
          frames: result.accepted,
          attempted: result.attempted,
          method: 'Aligned linear frame stack',
        },
      })
      limitedNight = result.accepted < 3
    } else if (['Night', 'Long exposure', 'Light trails'].includes(p.mode)) {
      if (p.mode === 'Night' && p.nightSeconds > 30)
        throw Error(
          'Extended Night capture needs worker canvas support. Choose 30 seconds or less on this browser.',
        )
      await shot(
        await stack(
          v,
          p.mode,
          p.mode === 'Night' ? p.nightSeconds || 5 : p.stack,
          () => cam.generation === gen && !document.hidden,
          notify,
          p.frameCount,
          p.nightStyle,
        ),
      )
    } else if (
      stabilizeShot &&
      typeof OffscreenCanvas !== 'undefined' &&
      typeof createImageBitmap === 'function'
    ) {
      const { captureNight } = await import('./night')
      const result = await captureNight(
        v,
        1,
        8,
        'Neutral stack',
        () => cam.generation === gen && !document.hidden,
        () => false,
        () => notify('Stabilizing suggested frame'),
      )
      await shot(result.canvas, {
        suggestedFrame: true,
        stabilizedFrames: result.accepted,
      })
    } else if (['Bracket', 'HDR fusion'].includes(p.mode)) await bracket()
    else {
      for (let i = 0; i < (p.mode === 'Burst' ? p.burstCount : 1); i++) {
        if (gen !== cam.generation) throw Error('Capture interrupted')
        await shot()
        if (p.mode === 'Burst') await delay(90)
      }
    }
    finder.classList.remove('snap')
    void finder.offsetWidth
    finder.classList.add('snap')
    if (p.haptics) navigator.vibrate?.(12)
    await latest()
    say(
      limitedNight
        ? 'Night photo saved with limited alignment. Use a stable support for longer captures.'
        : 'Saved to Gallery',
    )
    await storage()
  } finally {
    busy = false
    if (
      p.mode === 'AI auto filler' &&
      !detailEnabled &&
      cam.stream &&
      !document.hidden
    )
      void openDetail()
    nightRunning = nightFinish = false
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
      previousAnalysis = undefined
      lastObjectTime = 0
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
      if (!semanticTracking() && !portraitReady && !modelBusy) {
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
      await write('assets', 'lumora.lut', text)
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
      void erase('assets', 'lumora.lut')
      localStorage.removeItem('lumora.lut')
      p.grade = { ...baseGrade }
      save()
      grades()
    }),
  )
}
async function switchMode(mode: string) {
  if (busy || record) return
  const wasSlow = p.mode === 'Cinematic slow motion'
  stopDetail()
  p.mode = mode
  if (mode === 'Macro assist') p.monitor = 'Focus peaking'
  sync()
  sheet.close()
  resetAI()
  if (
    cam.stream &&
    (semanticTracking() ||
      isPortrait(mode) ||
      (mode === 'Cinematic video' && p.cinemaBlur))
  )
    void prepareModels()
  if (cam.stream && (mode === 'Cinematic slow motion' || wasSlow)) await start()
  if (mode === 'AI auto filler') void openDetail()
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
  const groups = [
    [
      'Photo',
      [
        'Photo',
        'Pro Photo',
        'Portrait',
        'Square portrait',
        'Landscape',
        'Street',
        'Studio',
        'Panorama',
        'Macro assist',
        'Document',
        'Monochrome',
        'Through window',
        'Tele detail',
        'AI auto filler',
      ],
    ],
    [
      'Low light and action',
      [
        'Night',
        'Low light',
        'Blue hour',
        'Long exposure',
        'Light trails',
        'HDR fusion',
        'Bracket',
        'Action',
        'Burst',
        'Best frame',
      ],
    ],
    ['Video', modes.filter(isVideo)],
  ] as const
  for (const [label, list] of groups) {
    b.append(el('h3', label))
    choices(b, [...list], p.mode, switchMode)
  }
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
  const setManual = async (k: string, val: string | number) => {
    await cam.set(k, val)
    p.hardwareValues[k] = val
    p.device = cam.actual.deviceId || p.device
    save()
  }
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
        setManual(key, v),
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
      i.onchange = safe(() => setManual(key, +i.value))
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
function performanceControls(b: HTMLElement) {
  select(
    b,
    'Preview performance',
    ['Auto', 'Smooth', 'Full preview'],
    p.performanceMode,
    (v) => {
      p.performanceMode = v
      previewTier = 0
      lastPaint = 0
      save()
    },
  )
  b.append(
    el(
      'small',
      'Smooth reduces live preview and AI workload. Saved photo resolution and selected recording dimensions stay the same.',
    ),
  )
}
async function checkOffline() {
  const controller = navigator.serviceWorker?.controller
  if (!controller)
    throw Error(
      'Lumora is still downloading. Keep it open online until the offline copy is ready.',
    )
  const channel = new MessageChannel()
  let timeout = 0
  try {
    return await new Promise<{ bytes: number; files: number }>(
      (resolve, reject) => {
        timeout = window.setTimeout(
          () => reject(Error('Offline download check took too long')),
          16000,
        )
        channel.port1.onmessage = ({ data }) =>
          data.error ? reject(Error(data.error)) : resolve(data)
        controller.postMessage('offline-status', [channel.port2])
      },
    )
  } finally {
    clearTimeout(timeout)
    channel.port1.close()
  }
}
function setup() {
  const b = panel('Camera settings')
  performanceControls(b)
  toggle(b, 'Full resolution lossless PNG', p.losslessPhoto, (v) => {
    p.losslessPhoto = v
    save()
  })
  if (p.losslessPhoto)
    b.append(
      el(
        'small',
        'Saves the selected framing as PNG and includes the original camera capture.',
      ),
    )
  if (p.mode === 'AI auto filler') {
    select(
      b,
      'AI effort',
      Object.keys(detailEfforts),
      p.autoFillerEffort,
      (v) => {
        p.autoFillerEffort = v
        save()
      },
    )
    toggle(b, 'Live AI detail preview', p.autoFillerLive, (v) => {
      p.autoFillerLive = v
      save()
      if (v) void openDetail()
    })
    b.append(
      button('Install Photo Enhance pack', async () => {
        const { packs } = await import('./packs')
        await packs()
        sheet.addEventListener('close', () => void openDetail(), { once: true })
      }),
      el(
        'small',
        'Detail is reconstructed. The original is included. Fine features on distant objects are estimates.',
      ),
    )
  }
  if (p.mode === 'Through window') {
    range(
      b,
      'Window haze and glare reduction',
      p.glassStrength,
      0,
      1,
      0.05,
      (v) => {
        p.glassStrength = v
        save()
      },
    )
    b.append(
      el('small', 'Reduces veiling haze and glare. The original is included.'),
    )
  }
  b.append(
    button('Exposure intelligence', () =>
      exposurePanel(p, cam, exposure, timing, sync),
    ),
  )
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
  select(
    b,
    'Multi-frame count',
    ['0', '2', '4', '8', '12', '16', '24', '32'],
    String(p.frameCount),
    (v) => {
      p.frameCount = +v
      save()
    },
    ['Adaptive', '2', '4', '8', '12', '16', '24', '32'],
  )
  range(b, 'Burst photos', p.burstCount, 2, 32, 1, (v) => {
    p.burstCount = v
    save()
  })
  select(
    b,
    'Night duration',
    ['0', '1', '2', '3', '5', '10', '15', '30', '60', '300'],
    String(p.nightSeconds),
    (v) => {
      p.nightSeconds = +v
      save()
    },
    [
      'Auto',
      '1 s',
      '2 s',
      '3 s',
      '5 s',
      '10 s',
      '15 s',
      '30 s',
      '1 min',
      '5 min',
    ],
  )
  if (p.mode === 'Night')
    b.append(
      el(
        'small',
        'Night stacks short camera frames. Use a tripod or solid support for 30 seconds and longer. Tap the shutter again to finish with the frames already captured.',
      ),
    )
  select(
    b,
    'Night scene',
    [
      'Natural',
      'Cityscape',
      'Indoor',
      'Concert',
      'Fireworks',
      'Light trails',
      'Night sky',
      'Portrait',
    ],
    p.nightStyle,
    (v) => {
      p.nightStyle = v
      save()
    },
  )
  range(b, 'Stack duration (seconds)', p.stack, 0.5, 8, 0.5, (v) => {
    p.stack = v
    save()
  })
  if (isPortrait(p.mode)) {
    select(
      b,
      'Portrait framing',
      ['Portrait', 'Square portrait'],
      p.mode,
      (v) => {
        p.mode = v
        sync()
        setup()
      },
      ['Current photo aspect', 'Square 1:1'],
    )
    select(
      b,
      'Portrait lighting',
      ['Natural', 'Softbox', 'Left softbox', 'Right softbox', 'Spotlight'],
      p.portraitLighting,
      (v) => {
        p.portraitLighting = v
        save()
      },
    )
    range(
      b,
      'Portrait lighting intensity',
      p.portraitLightStrength,
      0,
      1,
      0.05,
      (v) => {
        p.portraitLightStrength = v
        save()
      },
    )
    range(b, 'Portrait lighting warmth', p.portraitWarmth, -1, 1, 0.05, (v) => {
      p.portraitWarmth = v
      save()
    })
    range(b, 'Background dimming', p.portraitBackdrop, 0, 1, 0.05, (v) => {
      p.portraitBackdrop = v
      save()
    })
    select(
      b,
      'Portrait focus',
      ['Tap', 'Subject assist', 'Manual'],
      p.portraitFocus,
      (v) => {
        p.portraitFocus = v
        save()
        setup()
      },
    )
    b.append(
      button('Focus on subject', () => focusPortrait()),
      el(
        'small',
        'Lighting and background effects are applied when you take the photo.',
      ),
    )
    if (p.portraitFocus === 'Manual') manual(b)
    range(b, 'Software portrait blur', p.blur, 0, 20, 1, (v) => {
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
        p.hardwareValues = {}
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
  select(
    b,
    'Derivative processing',
    ['Post-process', 'Live', 'Buffered'],
    p.processing,
    (v) => {
      p.processing = v
      save()
    },
  )
  select(
    b,
    'Buffer budget (ms)',
    ['100', '250', '500', '1000', '2000'],
    String(p.bufferMs),
    (v) => {
      p.bufferMs = +v
      save()
    },
  )
  select(
    b,
    'Motion synthesis target',
    ['60', '120', '144', '165', '240', '360', '480', '720', '960', '1000'],
    String(p.interpolate),
    (v) => {
      p.interpolate = +v
      save()
    },
  )
  b.append(
    el(
      'small',
      'Live derivatives are silent and capped at a 960-pixel long edge. The original clip is saved first. Use High-speed original for the direct camera track.',
    ),
  )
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
    [
      '24',
      '25',
      '30',
      '48',
      '50',
      '60',
      '90',
      '120',
      '144',
      '165',
      '180',
      '240',
    ].filter(
      (x) =>
        !cam.track ||
        !cam.caps.frameRate ||
        +x <= (cam.caps.frameRate as any).max,
    ),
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
  range(b, 'Live subject-aware stabilization', p.stabilize, 0, 1, 0.05, (v) => {
    p.stabilize = v
    save()
    if (v && cam.stream && !objReady) void prepareModels()
  })
  toggle(b, 'Video subject placement guide', p.videoGuide, (v) => {
    p.videoGuide = v
    save()
    resetAI()
    if (v && cam.stream && !objReady) void prepareModels()
  })
  b.append(
    el(
      'small',
      'Guide marks stay on the viewfinder. Stabilization crops framed video. High-speed original records the direct camera track.',
    ),
  )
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
  b.append(
    button('Local model packs', async () => {
      const { packs } = await import('./packs')
      await packs()
    }),
    button('Media projects', async () => {
      const { library } = await import('./project-ui')
      await library(p)
    }),
    button('Render queue', async () => {
      const { queuePanel } = await import('./jobs')
      await queuePanel()
    }),
    button('Preferences & profiles', () => preferences(p, sync)),
    button('Exposure intelligence', () =>
      exposurePanel(p, cam, exposure, timing, sync),
    ),
    el('h3', 'Capture preferences'),
  )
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
            previewPath: finder.classList.contains('direct')
              ? 'Native video'
              : 'Graded renderer',
            sourceTiming: timing.metrics,
            encodeVideo: 'VideoEncoder' in window,
            decodeVideo: 'VideoDecoder' in window,
            encodeAudio: 'AudioEncoder' in window,
            workerCanvas: 'OffscreenCanvas' in window,
            webGPU: 'gpu' in navigator,
            physicalExposure: exposure.status,
            sensorRaw: 'Unavailable',
            interpolation: 'Software block motion with scene-cut holds',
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
  const offlineState = el(
    'small',
    navigator.serviceWorker?.controller
      ? 'Offline app copy ready'
      : 'Preparing offline app copy',
  )
  b.append(
    offlineState,
    button('Check offline download', async () => {
      offlineState.textContent = 'Checking local files…'
      try {
        const local = await checkOffline()
        offlineState.textContent =
          'Ready offline · ' +
          (local.bytes / 1e6).toFixed(2) +
          ' MB on this device'
      } catch (e) {
        offlineState.textContent = (e as Error).message
      }
    }),
  )
  performanceControls(b)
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
void migrateAsset('lumora.lut')
  .then((t) => {
    if (t) externalCube = parseCube(t)
  })
  .catch(say)
for (let i = 0; i < 38; i++) {
  const dot = el('i')
  dot.style.left = ((i * 37.3) % 99) + '%'
  dot.style.top = ((i * 19.7) % 96) + '%'
  dot.style.animationDelay = -(i % 8) / 8 + 's'
  dot.style.background = ['#fff', '#76e5ef', '#c3d7ff', '#b7a5ff'][i % 4]
  $('particles').append(dot)
}
run('start', () => {
  suspended = false
  return start()
})
run('setup', () => (record ? modePanel() : setup()))
run('tools', gridPanel)
run('framing', () => (record ? modePanel() : framing()))
run('grade', grades)
run('mode', modePanel)
run('shutter', capture)
run('portraitFocus', () => focusPortrait())
run('applyShot', () => {
  if (!pickedFrame || !v.videoWidth || busy || record) return
  if (pickedGeometry !== compositionGeometry(frame())) {
    hideSuggestions()
    return
  }
  const f = frame(),
    target = applyCrop(
      v.videoWidth,
      v.videoHeight,
      f.ratio,
      f.zoom,
      f.x,
      f.y,
      f.squeeze,
      pickedFrame,
    )
  p.x = target.x
  p.y = target.y
  p.zoom = target.zoom * hw
  resetAI()
  stabilizeShot = manualZoom = true
  sync()
  say('Suggested crop applied · stabilized capture ready')
})
run('compose', () => {
  if (p.intelligence === 'Off')
    throw Error(
      'Choose an intelligence level above Off in Exposure intelligence',
    )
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
  if (isPortrait(p.mode) && p.portraitFocus !== 'Manual') {
    const { x, y } = point
    place('focusMark', x, y)
    const mark = $('focusMark')
    mark.hidden = false
    setTimeout(() => (mark.hidden = true), 850)
    safe(() => focusAt(x, y))()
  } else if (!p.compose && !videoGuidance()) {
    if (!isPortrait(p.mode)) safe(() => focusAt(point!.x, point!.y))()
    return
  }
  if (p.compose && !isVideo(p.mode)) {
    analysisGen++
    analysisAt = 0
    hideSuggestions()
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
function suspendCapture() {
  suspended = true
  permitted = false
  modelAttempt++
  model?.dispose()
  objReady = portraitReady = false
  modelStatus = 'Paused'
  const active = record
  if (active) safe(finish)()
  active?.releaseInputs()
  acquiring?.releaseInputs()
  stop()
}
document.addEventListener('visibilitychange', () => {
  if (document.hidden) suspendCapture()
})
window.addEventListener('pagehide', suspendCapture)
document.addEventListener('freeze', suspendCapture)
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
