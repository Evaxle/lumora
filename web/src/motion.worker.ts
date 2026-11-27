import { luma, motionField } from './flow'
import { cameraMotion } from './motion-estimate'
let previous: Uint8Array | undefined
self.onmessage = ({
  data: { data, width, height, subject, strength, reset, generation },
}) => {
  const next = luma(data)
  let drift
  if (previous && !reset) {
    let difference = 0
    for (let i = 0; i < next.length; i += 4)
      difference += Math.abs(next[i] - previous[i])
    const mean = (difference * 4) / next.length
    if (mean > 1 && mean < 45)
      drift = cameraMotion(motionField(previous, next, width, height), subject)
  }
  previous = next
  self.postMessage({ generation, strength, ...drift })
}
