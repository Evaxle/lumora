export type Intent =
  | {
      kind: 'grade'
      profile: string
      exposure?: number
      highlights?: number
      sharpness?: number
    }
  | { kind: 'fps' | 'height' | 'slow'; n: number }
  | { kind: 'stabilize' }
export function interpret(text: string): Intent {
  const s = text.toLowerCase().trim()
  let m
  if (
    (m = s.match(/(\d+(?:\.\d+)?)\s*x\s*(?:slow|slower)/)) &&
    +m[1] >= 1 &&
    +m[1] <= 100
  )
    return { kind: 'slow', n: +m[1] }
  if ((m = s.match(/(\d+)\s*fps/)) && +m[1] >= 1 && +m[1] <= 1000)
    return { kind: 'fps', n: +m[1] }
  if ((m = s.match(/(\d+)\s*(k|p)\b/))) {
    const n = m[2] === 'k' ? +m[1] * 540 : +m[1]
    if (n >= 64 && n <= 4320) return { kind: 'height', n }
  }
  if (/stabili[sz]/.test(s)) return { kind: 'stabilize' }
  if (/highlight/.test(s))
    return {
      kind: 'grade',
      profile: 'Original',
      highlights: -0.22,
      exposure: -0.12,
    }
  if (/sharp|detail/.test(s))
    return { kind: 'grade', profile: 'Original', sharpness: 0.25 }
  if (/cinema|film/.test(s)) return { kind: 'grade', profile: 'Deep Cinema' }
  if (/portrait|skin/.test(s))
    return { kind: 'grade', profile: 'Neutral Portrait' }
  throw Error(
    'Try “recover highlights”, “convert to 240 FPS”, “upscale to 4K”, or “40x slow motion”.',
  )
}
