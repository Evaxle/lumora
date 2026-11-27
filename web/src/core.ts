export const ratios = [
  '3:4',
  '4:3',
  '2:3',
  '3:2',
  '1:1',
  '9:16',
  '16:9',
  '4:5',
  '5:4',
  '21:9',
  '2.39:1',
  '2.76:1',
  '1.85:1',
  'Full Screen',
  'Custom',
]
export const modes = [
  'Photo',
  'Pro Photo',
  'Portrait',
  'Square portrait',
  'Night',
  'Low light',
  'Blue hour',
  'AI auto filler',
  'Through window',
  'Landscape',
  'Street',
  'Tele detail',
  'Action',
  'Studio',
  'Panorama',
  'Best frame',
  'Burst',
  'Macro assist',
  'Bracket',
  'HDR fusion',
  'Light trails',
  'Long exposure',
  'Document',
  'Monochrome',
  'Video',
  'Pro Video',
  'Cinematic video',
  'Time-lapse',
  'High-speed original',
  'Slow motion',
  'Cinematic slow motion',
]
export const isPortrait = (mode: string) =>
  mode === 'Portrait' || mode === 'Square portrait'
export const isVideo = (mode: string) =>
  [
    'Video',
    'Pro Video',
    'Cinematic video',
    'Time-lapse',
    'High-speed original',
    'Slow motion',
    'Cinematic slow motion',
  ].includes(mode)
export const clamp = (n: number, min = 0, max = 1) =>
  Math.min(max, Math.max(min, n))
export function crop(
  w: number,
  h: number,
  ratio: number,
  zoom = 1,
  x = 0.5,
  y = 0.5,
  squeeze = 1,
) {
  const sw = Math.min(w, (h * ratio) / squeeze) / Math.max(1, zoom)
  const sh = (sw * squeeze) / ratio
  return {
    x: (w - sw) * clamp(x),
    y: Math.max(0, h - sh) * clamp(y),
    w: sw,
    h: sh,
  }
}
export const profiles: Record<string, number[]> = {
  Original: [1, 1, 0, 0],
  'F160C Cool Landscape': [1.06, 1.09, -0.035, 0.01],
  'F400N Neutral Film': [0.96, 0.94, 0.012, 0.025],
  'F800N Night Film': [0.95, 0.82, -0.02, 0.05],
  'Classic Chrome': [1.08, 0.76, -0.015, 0.035],
  'Cinematic Teal': [1.09, 0.87, -0.055, 0.018],
  'Warm Film': [1.03, 1.04, 0.06, 0.018],
  'Neutral Portrait': [0.97, 0.96, 0.02, 0.012],
  'Soft Pastel': [0.85, 0.8, 0.025, 0.055],
  'Vintage Analog': [0.92, 0.71, 0.065, 0.06],
  'Golden Hour': [1.04, 1.1, 0.085, 0.015],
  'Tungsten Night': [1.08, 0.88, -0.08, 0.025],
  'Bleach Bypass': [1.23, 0.5, 0.005, 0.02],
  'Deep Cinema': [1.18, 0.85, -0.035, 0.008],
  'High Contrast Monochrome': [1.25, 0, 0, 0],
  'Fine Grain Monochrome': [0.99, 0, 0, 0.035],
  'Clean Studio': [1.015, 1, 0, 0],
  'Natural Neutral': [0.95, 0.94, 0, 0.012],
  'Urban Street': [1.14, 0.76, -0.015, 0.021],
  'Cool Architecture': [1.09, 0.83, -0.05, 0.01],
  'Rich Forest': [1.06, 1.2, -0.012, 0.012],
  'Automotive Editorial': [1.14, 0.94, -0.016, 0.012],
  'Dark Cinematic': [1.23, 0.72, -0.045, 0.006],
}
export const baseGrade = {
  profile: 'Original',
  intensity: 1,
  exposure: 0,
  contrast: 1,
  saturation: 1,
  temperature: 0,
  tint: 0,
  highlights: 0,
  shadows: 0,
  whites: 0,
  blacks: 0,
  vibrance: 0,
  vignette: 0,
  grain: 0,
  sharpness: 0,
  denoise: 0,
  gamma: 1,
  red: 1,
  green: 1,
  blue: 1,
  hue: 0,
  bloom: 0,
  clarity: 0,
  texture: 0,
  dehaze: 0,
  halation: 0,
  chromaNoise: 0,
  shadowHue: 220,
  shadowTone: 0,
  highlightHue: 38,
  highlightTone: 0,
  selectHue: 110,
  selectWidth: 35,
  selectSat: 0,
  selectLight: 0,
  curveLow: 0,
  curveHigh: 0,
  redCurve: 0,
  greenCurve: 0,
  blueCurve: 0,
}
export type Grade = typeof baseGrade
export const defaults = {
  mode: 'Photo',
  photoRatio: '3:4',
  videoRatio: '9:16',
  customW: 3,
  customH: 4,
  zoom: 1,
  x: 0.5,
  y: 0.5,
  squeeze: 1,
  grid: 'Off',
  monitor: 'Off',
  monitors: [] as string[],
  peakingColor: '#76e5ef',
  letterbox: false,
  outside: false,
  compose: false,
  priority: 'Compose',
  explain: true,
  score: false,
  autoZoom: false,
  autoCapture: false,
  threshold: 88,
  battery: false,
  objects: false,
  original: false,
  format: 'image/jpeg',
  quality: 0.96,
  seconds: 0,
  stack: 1,
  blur: 9,
  portraitLighting: 'Natural',
  portraitLightStrength: 0.65,
  portraitWarmth: 0,
  portraitBackdrop: 0,
  portraitFocus: 'Tap',
  background: 'Blur',
  resolution: 1080,
  fps: 30,
  bitrate: 12,
  mic: false,
  micId: '',
  device: '',
  session: '',
  markers: true,
  interval: 2,
  stabilize: 0,
  videoGuide: true,
  losslessPhoto: false,
  autoFillerEffort: 'Balanced',
  autoFillerLive: true,
  glassStrength: 0.7,
  performanceMode: 'Auto',
  videoGrade: true,
  outputEdge: 0,
  encoder: 'Auto',
  dedup: false,
  metadata: false,
  geo: false,
  cinemaBlur: false,
  autoGrade: false,
  intelligence: 'Balanced',
  exposureProfile: 'AI Adaptive',
  ae: 'Guidance',
  meter: 'Multi-zone',
  angle: 180,
  mains: 0,
  maxTime: 1 / 30,
  minTime: 1 / 8000,
  isoLow: 25,
  isoHigh: 6400,
  isoTarget: 100,
  shutterTarget: 1 / 125,
  transition: 1,
  exposureLock: false,
  frameCount: 0,
  burstCount: 5,
  nightStyle: 'Natural',
  nightSeconds: 0,
  videoNeural: 0,
  slowFactor: 1,
  interpolate: 120,
  exportFPS: 30,
  upscale: 2,
  exportHeight: 1080,
  exportBitrate: 12,
  renderBudget: 256,
  hardwareValues: {} as Record<string, number | string | boolean>,
  haptics: true,
  processing: 'Post-process',
  bufferMs: 250,
  grade: { ...baseGrade },
}
export type Prefs = typeof defaults
export const schemaVersion = 2
export function validated(input: unknown): Prefs {
  const out = structuredClone(defaults)
  if (!input || typeof input !== 'object') return out
  const raw = input as Record<string, unknown>
  function assign(
    target: Record<string, unknown>,
    source: Record<string, unknown>,
  ) {
    for (const [k, base] of Object.entries(target)) {
      const v = source[k]
      if (
        typeof base === 'number' &&
        typeof v === 'number' &&
        Number.isFinite(v)
      )
        target[k] = clamp(v, -1e5, 1e5)
      else if (
        typeof base === 'string' &&
        typeof v === 'string' &&
        v.length < 2048
      )
        target[k] = v
      else if (typeof base === 'boolean' && typeof v === 'boolean')
        target[k] = v
      else if (Array.isArray(base) && Array.isArray(v))
        target[k] = v.filter((x) => typeof x === 'string').slice(0, 32)
    }
  }
  assign(out, raw)
  if (raw.grade && typeof raw.grade === 'object')
    assign(out.grade, raw.grade as Record<string, unknown>)
  if (!(out.grade.profile in profiles)) out.grade.profile = baseGrade.profile
  if (!modes.includes(out.mode)) out.mode = 'Photo'
  if (!ratios.includes(out.photoRatio)) out.photoRatio = '3:4'
  if (!ratios.includes(out.videoRatio)) out.videoRatio = '9:16'
  const groups: Record<string, string[]> = {
    portraitLighting: [
      'Natural',
      'Softbox',
      'Left softbox',
      'Right softbox',
      'Spotlight',
    ],
    portraitFocus: ['Tap', 'Subject assist', 'Manual'],
    autoFillerEffort: ['Fast', 'Balanced', 'High', 'Maximum'],
    performanceMode: ['Auto', 'Smooth', 'Full preview'],
    intelligence: ['Off', 'Lite', 'Balanced', 'Professional', 'Maximum'],
    ae: ['Guidance', 'Adaptive', 'Shutter priority', 'ISO priority', 'Manual'],
    format: ['image/jpeg', 'image/png', 'image/webp'],
    processing: ['Post-process', 'Live', 'Buffered'],
  }
  for (const [k, values] of Object.entries(groups))
    if (!values.includes(String(out[k as keyof Prefs])))
      Object.assign(out, { [k]: defaults[k as keyof Prefs] })
  const bounds: Record<string, number[]> = {
    angle: [1, 360],
    isoLow: [1, 204800],
    isoHigh: [1, 204800],
    isoTarget: [1, 204800],
    minTime: [0.000025, 30],
    maxTime: [0.000025, 30],
    shutterTarget: [0.000025, 30],
    transition: [0.1, 5],
    fps: [1, 240],
    resolution: [120, 8640],
    renderBudget: [32, 1024],
    exportHeight: [64, 4320],
    exportFPS: [1, 1000],
    interpolate: [1, 2000],
    slowFactor: [0.1, 100],
    zoom: [0.1, 100],
    glassStrength: [0, 1],
    portraitLightStrength: [0, 1],
    portraitWarmth: [-1, 1],
    portraitBackdrop: [0, 1],
    quality: [0.1, 1],
    x: [0, 1],
    y: [0, 1],
    customW: [1, 10000],
    customH: [1, 10000],
    frameCount: [0, 32],
    burstCount: [1, 32],
    nightSeconds: [0, 300],
    squeeze: [1, 3],
    stack: [0.25, 30],
    bitrate: [1, 100],
    bufferMs: [100, 2000],
    videoNeural: [0, 1],
    upscale: [1, 8],
    exportBitrate: [1, 200],
    blur: [0, 20],
    threshold: [0, 100],
    stabilize: [0, 1],
    outputEdge: [0, 8192],
    seconds: [0, 120],
    interval: [0.05, 600],
  }
  for (const [k, [min, max]] of Object.entries(bounds))
    Object.assign(out, { [k]: clamp(Number(out[k as keyof Prefs]), min, max) })
  out.maxTime = Math.max(out.minTime, out.maxTime)
  out.isoHigh = Math.max(out.isoLow, out.isoHigh)
  if (raw.hardwareValues && typeof raw.hardwareValues === 'object')
    for (const [k, v] of Object.entries(raw.hardwareValues)) {
      if (
        [
          'exposureCompensation',
          'focusDistance',
          'colorTemperature',
          'whiteBalanceMode',
          'exposureMode',
          'focusMode',
          'iso',
          'exposureTime',
          'torch',
          'fillLightMode',
        ].includes(k) &&
        (['string', 'boolean'].includes(typeof v) ||
          (typeof v === 'number' && Number.isFinite(v)))
      )
        out.hardwareValues[k] = v
    }
  return out
}
export function load(): Prefs {
  for (const key of [
    'lumora.settings',
    'lumora.settingsBackup',
    'lumora.studio',
  ]) {
    try {
      const str = localStorage.getItem(key)
      if (!str) continue
      const data = JSON.parse(str)
      if (!data || typeof data !== 'object' || Array.isArray(data)) continue
      if (
        key !== 'lumora.studio' &&
        ((data.version !== schemaVersion && data.version !== 1) ||
          !data.preferences)
      )
        continue
      return validated(data.preferences || data)
    } catch {}
  }
  return structuredClone(defaults)
}
let persistTimer = 0
export function persist(p: Prefs, immediate = false) {
  clearTimeout(persistTimer)
  const flush = () => {
    const str = JSON.stringify({ version: schemaVersion, preferences: p }),
      old = localStorage.getItem('lumora.settings')
    if (str === old) return
    if (old) {
      try {
        const data = JSON.parse(old)
        if (data.version === schemaVersion && data.preferences)
          localStorage.setItem('lumora.settingsBackup', old)
      } catch {}
    }
    localStorage.setItem('lumora.settings', str)
    localStorage.setItem('lumora.settingsVersion', String(schemaVersion))
  }
  if (immediate) flush()
  else
    persistTimer = window.setTimeout(() => {
      try {
        flush()
      } catch {
        window.dispatchEvent(new Event('lumora-storage-error'))
      }
    }, 120)
}
export function ratio(p: Prefs) {
  let r = isVideo(p.mode) ? p.videoRatio : p.photoRatio
  if (r === 'Full Screen') return innerWidth / innerHeight
  if (r === 'Custom') return clamp(p.customW / p.customH, 0.1, 10)
  const [w, h] = r.split(':').map(Number)
  return w / h || 0.75
}
export const blobOf = (c: HTMLCanvasElement, type = 'image/jpeg', q = 0.96) =>
  new Promise<Blob>((ok, no) =>
    c.toBlob((b) => (b ? ok(b) : no(Error('Image encoding failed'))), type, q),
  )
export function surface(w: number, h: number) {
  const c = document.createElement('canvas')
  c.width = Math.max(1, Math.round(w))
  c.height = Math.max(1, Math.round(h))
  return c
}
export const delay = (ms: number) =>
  new Promise((resolve) => setTimeout(resolve, ms))
export function filename(blob: Blob, prefix = 'Lumora') {
  return (
    prefix +
    '-' +
    new Date().toISOString().replace(/[:.]/g, '-') +
    '.' +
    (blob.type.split(/[;/]/)[1]?.replace('jpeg', 'jpg') || 'bin')
  )
}
