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
  'Night',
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
  'Slow motion',
]
export const isVideo = (mode: string) =>
  [
    'Video',
    'Pro Video',
    'Cinematic video',
    'Time-lapse',
    'Slow motion',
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
  videoGrade: true,
  outputEdge: 0,
  encoder: 'Auto',
  dedup: false,
  metadata: false,
  geo: false,
  cinemaBlur: false,
  autoGrade: false,
  grade: { ...baseGrade },
}
export type Prefs = typeof defaults
export function load(): Prefs {
  try {
    const v = JSON.parse(localStorage.getItem('lumora.studio') || '{}')
    return {
      ...defaults,
      ...v,
      grade: { ...baseGrade, ...v.grade },
      autoCapture: false,
    }
  } catch {
    return structuredClone(defaults)
  }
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
