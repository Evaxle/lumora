import { clamp, type Prefs } from './core'
import { all, read, write } from './vault'
import { pages, type Item } from './store'
export type Ease =
  | 'Linear'
  | 'Hold'
  | 'Ease in'
  | 'Ease out'
  | 'Ease in out'
  | 'Bezier'
export interface Key {
  t: number
  v: number
  ease: Ease
  c1: number
  c2: number
}
export type Property =
  | 'x'
  | 'y'
  | 'scale'
  | 'rotation'
  | 'opacity'
  | 'speed'
  | 'volume'
  | 'exposure'
  | 'saturation'
  | 'blur'
export interface Clip {
  id: string
  asset: number
  kind: 'Video' | 'Audio' | 'Image' | 'Text' | 'Color' | 'Adjustment'
  name: string
  track: number
  start: number
  length: number
  offset: number
  span: number
  reverse: boolean
  freeze: boolean
  mirror: boolean
  muted: boolean
  value: Record<Property, number>
  keys: Partial<Record<Property, Key[]>>
  fade: number
  transition: string
  pan: number
  highpass: number
  lowpass: number
  compress: boolean
  gate: number
  text: string
  color: string
  blend: GlobalCompositeOperation
  fit: 'cover' | 'contain'
  effect: string
  intensity: number
}
export interface Project {
  noise?: number
  flicker?: number
  neural?: number
  id: string
  name: string
  modified: number
  version: number
  clips: Clip[]
  markers: number[]
  width: number
  height: number
  fps: number
  motionFPS: number
  bitrate: number
  codec: string
  audio: boolean
  interpolation: boolean
  status: 'Draft' | 'Completed'
  source?: number
}
export function fresh(p: Prefs, name = 'Untitled project'): Project {
  return {
    id: crypto.randomUUID(),
    name,
    modified: Date.now(),
    version: 1,
    clips: [],
    markers: [],
    width: Math.round((p.exportHeight * 16) / 9 / 2) * 2,
    height: p.exportHeight,
    fps: p.exportFPS,
    motionFPS: p.interpolate,
    bitrate: p.exportBitrate,
    codec: 'Auto',
    audio: true,
    interpolation: true,
    neural: p.videoNeural,
    status: 'Draft',
  }
}
export function clip(
  kind: Clip['kind'],
  name: string,
  asset = -1,
  span = 3,
): Clip {
  return {
    id: crypto.randomUUID(),
    kind,
    name,
    asset,
    track: 0,
    start: 0,
    length: span,
    offset: 0,
    span,
    reverse: false,
    freeze: false,
    mirror: false,
    muted: false,
    value: {
      x: 0.5,
      y: 0.5,
      scale: 1,
      rotation: 0,
      opacity: 1,
      speed: 1,
      volume: 1,
      exposure: 0,
      saturation: 1,
      blur: 0,
    },
    keys: {},
    fade: 0,
    transition: 'Dissolve',
    pan: 0,
    highpass: 0,
    lowpass: 22000,
    compress: false,
    gate: 0,
    text: 'Title',
    color: '#ffffff',
    blend: 'source-over',
    fit: 'contain',
    effect: 'None',
    intensity: 0.5,
  }
}
export function evaluate(c: Clip, k: Property, t: number) {
  const keys = c.keys[k]
  if (!keys?.length) return c.value[k]
  if (t <= keys[0].t) return keys[0].v
  for (let i = 1; i < keys.length; i++) {
    const a = keys[i - 1],
      b = keys[i]
    if (t > b.t) continue
    const x = clamp((t - a.t) / Math.max(0.000001, b.t - a.t))
    let f = x
    if (a.ease === 'Hold') f = 0
    if (a.ease === 'Ease in') f = x * x
    if (a.ease === 'Ease out') f = 1 - (1 - x) ** 2
    if (a.ease === 'Ease in out') f = x * x * (3 - 2 * x)
    if (a.ease === 'Bezier')
      f = 3 * (1 - x) ** 2 * x * a.c1 + 3 * (1 - x) * x * x * a.c2 + x ** 3
    return a.v + (b.v - a.v) * f
  }
  return keys.at(-1)!.v
}
function area(k: Key, x: number) {
  switch (k.ease) {
    case 'Hold':
      return 0
    case 'Ease in':
      return x ** 3 / 3
    case 'Ease out':
      return x * x - x ** 3 / 3
    case 'Ease in out':
      return x ** 3 - x ** 4 / 2
    case 'Bezier':
      return (
        1.5 * k.c1 * x * x +
        (-2 * k.c1 + k.c2) * x ** 3 +
        ((3 * k.c1 - 3 * k.c2 + 1) * x ** 4) / 4
      )
    default:
      return (x * x) / 2
  }
}
export function sourceTime(c: Clip, t: number) {
  const keys = c.keys.speed
  let distance = 0
  if (!c.freeze) {
    if (!keys?.length) distance = t * c.value.speed
    else {
      distance = Math.min(t, keys[0].t) * keys[0].v
      for (let i = 1; i < keys.length && t > keys[i - 1].t; i++) {
        const a = keys[i - 1],
          b = keys[i],
          dt = b.t - a.t,
          x = clamp((t - a.t) / dt)
        distance += dt * (a.v * x + (b.v - a.v) * area(a, x))
      }
      const last = keys.at(-1)!
      distance += Math.max(0, t - last.t) * last.v
    }
  }
  return clamp(
    c.offset + (c.reverse ? -distance : distance),
    0,
    Math.max(0, c.span - 0.000001),
  )
}
export const lengthOf = (p: Project) =>
  Math.max(0, ...p.clips.map((c) => c.start + c.length))
export function addKey(
  c: Clip,
  k: Property,
  t: number,
  v: number,
  ease: Ease = 'Linear',
  c1 = 0.2,
  c2 = 0.8,
) {
  const keys = c.keys[k] || []
  c.keys[k] = [
    ...keys.filter((a) => Math.abs(a.t - t) > 0.00001),
    { t, v, ease, c1, c2 },
  ].sort((a, b) => a.t - b.t)
}
export function split(c: Clip, t: number) {
  const local = t - c.start
  if (local <= 0 || local >= c.length)
    throw Error('Place the playhead inside this clip')
  const right = structuredClone(c)
  right.id = crypto.randomUUID()
  right.start = t
  right.length -= local
  right.offset = sourceTime(c, local)
  for (const k of Object.keys(c.keys) as Property[]) {
    const v = evaluate(c, k, local),
      keys = c.keys[k]!
    right.keys[k] = keys
      .filter((a) => a.t > local)
      .map((a) => ({ ...a, t: a.t - local }))
    addKey(right, k, 0, v, keys.filter((a) => a.t <= local).at(-1)?.ease)
    c.keys[k] = keys.filter((a) => a.t < local)
    addKey(c, k, local, v)
  }
  c.length = local
  return right
}
export async function saveProject(p: Project) {
  p.modified = Date.now()
  await write('projects', p.id, structuredClone(p))
}
export async function mediaList() {
  const assets = new Map<number, Item>()
  for await (const page of pages())
    for (const i of page) if (!i.deleted) assets.set(i.id!, i)
  return assets
}
export function validateProject(p: Project) {
  if (
    !p ||
    p.version !== 1 ||
    typeof p.name !== 'string' ||
    !Array.isArray(p.clips) ||
    p.clips.length > 500 ||
    !Number.isFinite(p.width) ||
    !Number.isFinite(p.height) ||
    p.width < 16 ||
    p.height < 16 ||
    p.width * p.height > 60e6 ||
    !Number.isFinite(p.fps) ||
    p.fps < 1 ||
    p.fps > 1000 ||
    !Number.isFinite(p.motionFPS) ||
    p.motionFPS < 1 ||
    p.motionFPS > 2000 ||
    !Number.isFinite(p.bitrate) ||
    p.bitrate <= 0 ||
    p.bitrate > 300
  )
    throw Error('Invalid project settings')
  for (const c of p.clips) {
    if (
      !['Video', 'Audio', 'Image', 'Text', 'Color', 'Adjustment'].includes(
        c.kind,
      ) ||
      ![
        c.start,
        c.length,
        c.offset,
        c.span,
        c.track,
        ...Object.values(c.value),
      ].every(Number.isFinite) ||
      c.start < 0 ||
      c.length <= 0 ||
      c.length > 86400 ||
      Object.values(c.keys).some(
        (seq) =>
          !Array.isArray(seq) ||
          seq.length > 10000 ||
          seq.some((k) => !Number.isFinite(k.t) || !Number.isFinite(k.v)),
      )
    )
      throw Error('Invalid timeline clip')
  }
  return p
}
export async function version(p: Project) {
  const key = p.id + ':history',
    versions = (await read<Project[]>('revisions', key)) || []
  versions.push(structuredClone(p))
  await write('revisions', key, versions.slice(-15))
}
export const listProjects = () => all<Project>('projects')
