import { clamp, crop, type Grade } from './core'

export const lenses = [
  [0.5, 'Ultra wide'],
  [0.75, 'Wide'],
  [1, 'Main'],
  [1.25, 'Travel'],
  [1.5, 'Street'],
  [2, 'Portrait'],
  [2.5, 'Short tele'],
  [3, 'Tele'],
  [4, 'Detail'],
  [5, 'Long tele'],
  [6, 'Wildlife'],
  [8, 'Super tele'],
  [10, 'Distant detail'],
  [12, 'Extreme crop'],
  [16, 'Scope crop'],
  [20, 'Maximum crop'],
] as const

export const photoLooks: Record<string, Partial<Grade>> = {
  Landscape: {
    profile: 'F160C Cool Landscape',
    highlights: -0.12,
    clarity: 0.1,
  },
  Street: { profile: 'Urban Street', highlights: -0.12 },
  'Blue hour': { profile: 'F800N Night Film', highlights: -0.2, shadows: 0.14 },
  'Tele detail': { sharpness: 0.18, denoise: 0.24, chromaNoise: 0.18 },
  'Through window': { dehaze: 0.15, clarity: 0.12, highlights: -0.1 },
}
export const detailEfforts = {
  Fast: { edge: 224, live: 48, scale: 1.5, strength: 0.42, interval: 1600 },
  Balanced: { edge: 384, live: 72, scale: 2, strength: 0.65, interval: 2000 },
  High: { edge: 640, live: 88, scale: 2, strength: 0.82, interval: 2600 },
  Maximum: { edge: 960, live: 104, scale: 2, strength: 0.96, interval: 3400 },
} as const

export function suggestedFrames(
  x: number,
  y: number,
  width: number,
  height: number,
  currentZoom: number,
) {
  const minimum = Math.min(1, Math.max(width, height) * 1.35)
  const primary = clamp(Math.max(0.65, minimum, currentZoom / 8), 0.65, 1)
  if (primary > 0.96) return []
  return [primary, Math.max(0.53, minimum, currentZoom / 10, primary * 0.81)]
    .filter((size, i, all) => i === 0 || all[0] - size > 0.075)
    .map((size) => ({
      size,
      left: clamp(x - size * 0.5, 0, 1 - size),
      top: clamp(y - size * 0.5, 0, 1 - size),
    }))
}
export function applyCrop(
  w: number,
  h: number,
  ratio: number,
  zoom: number,
  x: number,
  y: number,
  squeeze: number,
  suggestion: ReturnType<typeof suggestedFrames>[number],
) {
  const source = crop(w, h, ratio, zoom, x, y, squeeze)
  const output = crop(w, h, ratio, zoom / suggestion.size, 0.5, 0.5, squeeze)
  return {
    zoom: zoom / suggestion.size,
    x: clamp(
      (source.x + source.w * suggestion.left) / Math.max(0.0001, w - output.w),
    ),
    y: clamp(
      (source.y + source.h * suggestion.top) / Math.max(0.0001, h - output.h),
    ),
  }
}
