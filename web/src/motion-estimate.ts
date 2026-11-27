import type { Field } from './flow'
export interface SubjectRegion {
  x: number
  y: number
  width: number
  height: number
}

export function cameraMotion(field: Field, subject?: SubjectRegion) {
  const candidates: { x: number; y: number }[] = []
  for (let i = 0; i < field.dx.length; i++) {
    const x = ((i % field.cols) * 8 + 4) / field.w
    const y = (Math.floor(i / field.cols) * 8 + 4) / field.h
    if (field.error[i] > 19 || x < 0.1 || x > 0.9 || y < 0.1 || y > 0.9)
      continue
    if (
      subject &&
      Math.abs(x - subject.x) < subject.width * 0.6 &&
      Math.abs(y - subject.y) < subject.height * 0.6
    )
      continue
    candidates.push({ x: field.dx[i], y: field.dy[i] })
  }
  if (candidates.length < 5) return
  const middle = Math.floor(candidates.length / 2)
  const dx = candidates.map((p) => p.x).sort((a, b) => a - b)[middle]
  const dy = candidates.map((p) => p.y).sort((a, b) => a - b)[middle]
  const support =
    candidates.filter((p) => Math.hypot(p.x - dx, p.y - dy) <= 2.1).length /
    candidates.length
  if (support < 0.45) return
  return { x: dx / field.w, y: dy / field.h }
}
