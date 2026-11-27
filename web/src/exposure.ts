import { clamp, isVideo, type Prefs } from './core'
import type { Camera } from './camera'
export const levels = ['Off', 'Lite', 'Balanced', 'Professional', 'Maximum']
export const strategies = [
  'AI Adaptive',
  'Studio Quality',
  'Motion Freeze',
  'Cinematic',
  'Low Light',
  'Highlight Protection',
  'Portrait',
  'Sports',
  'Creative blur',
  'Low noise',
]
export class Timing {
  samples: { pts: number; count: number; now: number }[] = []
  duplicates = 0
  add(pts: number, count: number, now: number) {
    const last = this.samples.at(-1)
    if (last && pts < last.pts) this.reset()
    if (last?.pts === pts) {
      this.duplicates++
      return
    }
    this.samples.push({ pts, count, now })
    while (
      this.samples.length > 200 ||
      (this.samples.length > 2 && pts - this.samples[0].pts > 3)
    )
      this.samples.shift()
  }
  reset() {
    this.samples = []
    this.duplicates = 0
  }
  get metrics() {
    const a = this.samples[0],
      b = this.samples.at(-1)
    if (!a || !b || b.pts - a.pts < 0.45)
      return {
        source: 0,
        preview: 0,
        missed: 0,
        repeatedTimestamps: this.duplicates,
      }
    return {
      source: +((b.count - a.count) / (b.pts - a.pts)).toFixed(2),
      preview: +(((this.samples.length - 1) * 1000) / (b.now - a.now)).toFixed(
        2,
      ),
      missed: Math.max(0, b.count - a.count - (this.samples.length - 1)),
      repeatedTimestamps: this.duplicates,
    }
  }
}
export interface Measurement {
  metered: number
  lighting: number
  movement: number
  noise: number
  clipped: number
  detail: number
  flow: number
  label: string
  scene: string
}
export function decide(
  p: Prefs,
  r: Measurement,
  actual: Record<string, any>,
  fps: number,
) {
  const video = isVideo(p.mode),
    profile = p.exposureProfile,
    action =
      profile === 'Sports' ||
      profile === 'Motion Freeze' ||
      /bird|car|truck|motorcycle/.test(r.label),
    stable = r.flow < 0.6 && r.movement < 4
  let denominator =
    (action ? 500 : profile === 'Portrait' || r.label === 'person' ? 125 : 60) *
    Math.sqrt(Math.max(1, p.zoom)) *
    (1 + Math.min(8, r.flow) * 0.23)
  if (
    stable &&
    r.metered < 75 &&
    ['AI Adaptive', 'Low Light', 'Low noise'].includes(profile)
  )
    denominator /= Math.min(5, 1 + (75 - r.metered) / 18)
  if (
    (profile === 'Low noise' || profile === 'Studio Quality') &&
    stable &&
    r.noise > 4
  )
    denominator /= Math.min(2, 1 + r.noise / 36)
  if (profile === 'Creative blur') denominator /= 3
  let seconds = video ? p.angle / (360 * Math.max(1, fps)) : 1 / denominator
  if (p.ae === 'Manual' || p.ae === 'Shutter priority')
    seconds = p.shutterTarget
  let ev = clamp(
    Math.log2(
      (profile === 'Highlight Protection'
        ? 92
        : profile === 'Low Light'
          ? 105
          : 118) / Math.max(5, r.metered),
    ),
    -2,
    2,
  )
  if (r.clipped > 0.055) ev = Math.min(ev, -Math.min(1, r.clipped * 2.5))
  const currentTime = Number(actual.exposureTime) / 10000,
    currentISO = Number(actual.iso)
  if (p.ae === 'ISO priority' && currentISO > 0 && currentTime > 0)
    seconds = (currentTime * currentISO * 2 ** ev) / p.isoTarget
  const ceiling = video ? Math.min(p.maxTime, 1 / Math.max(1, fps)) : p.maxTime
  seconds = clamp(seconds, Math.min(p.minTime, ceiling), ceiling)
  if (p.mains && seconds >= 1 / (2 * p.mains)) {
    const tick = 1 / (2 * p.mains)
    seconds = clamp(
      Math.max(tick, Math.round(seconds / tick) * tick),
      p.minTime,
      ceiling,
    )
  }
  const iso =
    currentTime > 0 && currentISO > 0
      ? clamp(
          p.ae === 'ISO priority' || p.ae === 'Manual'
            ? p.isoTarget
            : ((currentISO * currentTime) / seconds) * 2 ** ev,
          p.isoLow,
          p.isoHigh,
        )
      : undefined
  return {
    seconds,
    iso,
    ev,
    angle: seconds * fps * 360,
    stable,
    reason: action
      ? 'Motion protection'
      : r.clipped > 0.055
        ? 'Preserve highlights'
        : stable && r.metered < 75
          ? 'Stable low-light exposure'
          : video
            ? 'Video shutter angle'
            : 'Handheld detail',
  }
}
export class ExposureController {
  active = false
  last = 0
  status = 'Guidance'
  recommendation?: ReturnType<typeof decide>
  async update(p: Prefs, r: Measurement, cam: Camera, measured: number) {
    const track = cam.track
    if (!track || p.intelligence === 'Off') return
    const actual = cam.actual as Record<string, any>,
      fps = measured || actual.frameRate || p.fps
    const goal = (this.recommendation = decide(p, r, actual, fps))
    if (
      this.active ||
      p.ae === 'Guidance' ||
      p.exposureLock ||
      performance.now() - this.last < Math.max(400, 1350 / p.transition)
    )
      return
    const caps = cam.caps,
      mode = caps.exposureMode as string[] | undefined
    if (
      !Array.isArray(mode) ||
      !mode.includes('manual') ||
      !caps.exposureTime
    ) {
      this.status = 'Native automatic exposure · guidance only'
      return
    }
    this.last = performance.now()
    this.active = true
    try {
      const next: Record<string, unknown> = {
        ...cam.applied,
        exposureMode: 'manual',
      }
      function target(k: string, n: number) {
        const cap = caps[k]
        if (!cap || typeof cap !== 'object' || !('min' in cap)) return
        const current = Number(actual[k]),
          step = cap.step || 1
        const value =
          Number.isFinite(current) && current > 0 && p.ae !== 'Manual'
            ? current *
              2 **
                clamp(
                  Math.log2(n / current),
                  -0.3 * p.transition,
                  0.3 * p.transition,
                )
            : n
        next[k] = clamp(
          cap.min + Math.round((value - cap.min) / step) * step,
          cap.min,
          cap.max,
        )
      }
      target('exposureTime', goal.seconds * 10000)
      if (goal.iso !== undefined) target('iso', goal.iso)
      if (Object.entries(next).every(([k, v]) => actual[k] === v)) return
      await track.applyConstraints({
        ...track.getConstraints(),
        advanced: [next],
      })
      if (cam.track !== track) return
      const read = track.getSettings() as Record<string, any>
      if (
        read.exposureMode === 'manual' &&
        Number.isFinite(read.exposureTime)
      ) {
        cam.applied = next
        this.status =
          'Hardware readback · ' +
          (read.exposureTime / 10000).toFixed(5) +
          ' s' +
          (Number.isFinite(read.iso) ? ' · ISO ' + read.iso : '')
      } else this.status = 'Requested · physical exposure unverified'
    } catch (e) {
      this.status = 'Guidance · ' + (e as Error).message
    } finally {
      this.active = false
    }
  }
}
