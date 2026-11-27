import { trackPoint, aimAxis } from './compose-track'
import { motionField } from './flow'
let previous: Uint8Array | undefined,
  center = { x: 0.5, y: 0.5 },
  last = '',
  streak = 0,
  accepted = '',
  generation = -1,
  identity = '',
  lastPoint = '',
  tracking = false,
  aimX = 0.5,
  aimY = 0.5,
  centered = false,
  compositionAligned = false
let geometryWidth = 0,
  geometryHeight = 0,
  cell = new Uint8Array(),
  positionWeight = new Float32Array(),
  lastDetection = -1
self.onmessage = ({ data: m }) => {
  if (generation !== m.generation) {
    previous = undefined
    center = { x: 0.5, y: 0.5 }
    generation = m.generation
    identity = ''
    tracking = false
    lastPoint = ''
    last = accepted = ''
    streak = 0
    aimX = aimY = 0.5
    centered = compositionAligned = false
  }
  const scopes = new Set<string>(m.monitors),
    showWave = scopes.has('Waveform'),
    showVector = scopes.has('Vectorscope'),
    showParade = scopes.has('RGB parade'),
    showBins = scopes.has('RGB histogram') || scopes.has('Luma histogram'),
    zebra = scopes.has('Zebras'),
    clipping = scopes.has('Clipping'),
    peaking = scopes.has('Focus peaking'),
    falseColor = scopes.has('False color')
  const { pixels: d, w, h, priority, point, objects } = m,
    n = w * h,
    Y = new Uint8Array(n),
    bins = !showBins
      ? []
      : Array.from({ length: 4 }, () => new Array(64).fill(0)),
    heat = new Float32Array(12 * 9),
    wave = new Uint8ClampedArray(showWave ? 128 * 64 * 4 : 0),
    vectors = new Uint8ClampedArray(showVector ? 64 * 64 * 4 : 0),
    parade = new Uint8ClampedArray(showParade ? 126 * 64 * 4 : 0),
    overlay = new Uint8ClampedArray(
      zebra || clipping || peaking || falseColor ? n * 4 : 0,
    )
  if (w !== geometryWidth || h !== geometryHeight) {
    geometryWidth = w
    geometryHeight = h
    cell = new Uint8Array(n)
    positionWeight = new Float32Array(n)
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const i = y * w + x
        cell[i] = Math.floor((y * 9) / h) * 12 + Math.floor((x * 12) / w)
        positionWeight[i] =
          0.45 +
          0.55 * Math.sin((Math.PI * x) / w) * Math.sin((Math.PI * y) / h)
      }
  }
  let sum = 0,
    light = 0,
    dark = 0,
    motion = 0,
    sharp = 0,
    red = 0,
    blue = 0,
    green = 0,
    symmetry = 0,
    topBlue = 0,
    edgeX = 0,
    edgeY = 0,
    slope = 0,
    slopeWeight = 0
  for (let j = 0; j < n; j++) {
    let i = j * 4,
      x = j % w,
      y = Math.floor(j / w),
      r = d[i],
      g = d[i + 1],
      b = d[i + 2],
      v = Math.round(0.2126 * r + 0.7152 * g + 0.0722 * b)
    Y[j] = v
    sum += v
    light += Number(v > 245)
    dark += Number(v < 15)
    red += r
    blue += b
    green += g
    if (y < h * 0.45 && b > r * 1.15 && b > g) topBlue++
    if (showBins) {
      bins[0][v >> 2]++
      bins[1][r >> 2]++
      bins[2][g >> 2]++
      bins[3][b >> 2]++
    }
    if (previous?.length === n) motion += Math.abs(v - previous[j])
    let gx = x ? v - Y[j - 1] : 0,
      gy = y ? v - Y[j - w] : 0,
      edge = Math.abs(gx) + Math.abs(gy)
    sharp += edge
    edgeX += Math.abs(gx)
    edgeY += Math.abs(gy)
    if (Math.abs(gy) > 24 && Math.abs(gx) < Math.abs(gy) * 0.55) {
      slope += (gx / gy) * Math.abs(gy)
      slopeWeight += Math.abs(gy)
    }
    heat[cell[j]] += (edge + Math.abs(r - b) * 0.12) * positionWeight[j]
    if (showWave) {
      const at =
        (Math.min(63, 63 - (v >> 2)) * 128 + Math.floor((x * 128) / w)) * 4
      wave[at + 1] += 38
      wave[at + 3] = 255
    }
    if (showVector) {
      const vu = Math.max(0, Math.min(63, Math.round(32 + (b - v) * 0.16))),
        vv = Math.max(0, Math.min(63, Math.round(32 - (r - v) * 0.16)))
      const at = (vv * 64 + vu) * 4
      vectors[at + 1] += 28
      vectors[at + 3] = 255
    }
    if (showParade)
      [r, g, b].forEach((ch, k) => {
        let p = ((63 - (ch >> 2)) * 126 + k * 42 + Math.floor((x * 42) / w)) * 4
        parade[p + k] += 36
        parade[p + 3] = 255
      })
    let color: number[] | undefined
    if (zebra && v > 239 && (x + y) % 8 < 4) color = [255, 221, 80, 185]
    if (clipping && (v < 10 || v > 247))
      color = v < 10 ? [60, 105, 255, 175] : [255, 65, 60, 175]
    if (peaking && edge > 62) color = m.peak
    if (falseColor)
      color =
        v < 24
          ? [63, 70, 220, 160]
          : v < 80
            ? [52, 166, 174, 150]
            : v < 170
              ? [70, 185, 90, 120]
              : v < 235
                ? [242, 185, 63, 145]
                : [240, 68, 48, 170]
    if (color) overlay.set(color, i)
  }
  for (let j = 0; j < n; j++)
    symmetry += Math.abs(Y[j] - Y[Math.floor(j / w) * w + w - 1 - (j % w)])
  const localMotion =
    m.fast && tracking && previous?.length === n && motion / n > 1
      ? trackPoint(previous, Y, w, h, center.x, center.y)
      : undefined
  const flowData =
    !m.fast && previous?.length === n && motion / n > 1.8
      ? motionField(previous, Y, w, h)
      : undefined
  const flow = flowData
    ? Array.from(flowData.dx, (v, i) => Math.hypot(v, flowData.dy[i])).sort(
        (a, b) => a - b,
      )[Math.floor(flowData.dx.length * 0.7)]
    : localMotion?.motion || 0
  let flatNoise = 0,
    samples = 0,
    weighted = 0,
    weightSum = 0
  const pointKey = point ? point.x + ',' + point.y : ''
  const reselected = pointKey !== lastPoint
  lastPoint = pointKey
  const origin = reselected && point ? point : center,
    block = flowData
      ? Math.min(flowData.rows - 1, Math.floor((origin.y * h) / 8)) *
          flowData.cols +
        Math.min(flowData.cols - 1, Math.floor((origin.x * w) / 8))
      : 0
  const predicted =
    flowData && flowData.error[block] < 24
      ? {
          x: Math.max(0, Math.min(1, origin.x + flowData.dx[block] / w)),
          y: Math.max(0, Math.min(1, origin.y + flowData.dy[block] / h)),
        }
      : localMotion && !reselected
        ? localMotion
        : origin
  const scoreObject = (o: any) => {
    const distance = Math.hypot(o.x - predicted.x, o.y - predicted.y),
      confidence = o.confidence * Math.min(0.72, Math.sqrt(o.area))
    return point
      ? 1 / (0.05 + distance) + confidence
      : confidence +
          (tracking && o.label === identity
            ? 0.35 * Math.exp(-distance * 6)
            : 0)
  }
  const target = objects?.reduce(
    (best: any, o: any) =>
      !best || scoreObject(o) > scoreObject(best) ? o : best,
    null,
  )
  const preferred =
    m.meter === 'Face priority'
      ? objects?.find((o: any) => o.label === 'person') || target || predicted
      : target || point || center
  const centerMeter = m.meter === 'Center weighted',
    weightedMode = [
      'Center weighted',
      'Subject priority',
      'Face priority',
      'AI scene-aware',
    ].includes(m.meter)
  for (let y = 1; y < h - 1; y++)
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x,
        v = Y[i],
        avg = (Y[i - 1] + Y[i + 1] + Y[i - w] + Y[i + w]) / 4
      if (Math.abs(Y[i - 1] - Y[i + 1]) + Math.abs(Y[i - w] - Y[i + w]) < 14) {
        flatNoise += Math.abs(v - avg)
        samples++
      }
      const dx = x / w - (centerMeter ? 0.5 : preferred.x),
        dy = y / h - (centerMeter ? 0.5 : preferred.y),
        dist = dx * dx + dy * dy
      const wt =
        m.meter === 'Highlight weighted'
          ? 0.25 + 3 * (v / 255) ** 3
          : m.meter === 'Spot'
            ? Number(dist < 0.015)
            : weightedMode
              ? 0.1 + Math.exp(-dist * 14)
              : 1
      weighted += v * wt
      weightSum += wt
    }
  const noise = flatNoise / Math.max(1, samples),
    metered = weighted / Math.max(1, weightSum)
  previous = Y
  let winner = 0
  for (let k = 1; k < heat.length; k++) {
    const bias = (i: number) =>
      point
        ? 1 /
          (0.06 +
            Math.hypot(
              ((i % 12) + 0.5) / 12 - predicted.x,
              (Math.floor(i / 12) + 0.5) / 9 - predicted.y,
            ))
        : 1
    if (heat[k] * bias(k) > heat[winner] * bias(winner)) winner = k
  }
  let tx = ((winner % 12) + 0.5) / 12,
    ty = (Math.floor(winner / 12) + 0.5) / 9,
    area = 0,
    label = ''
  if (target) {
    ;({ x: tx, y: ty, area, label } = target)
    if (
      tracking &&
      !reselected &&
      lastDetection === m.detectedAt &&
      identity === label
    ) {
      tx = predicted.x
      ty = predicted.y
    }
    lastDetection = m.detectedAt
    identity = label
  }
  const hasSubject =
    !!target ||
    (sharp / n > 1.5 &&
      heat[winner] > (heat.reduce((a, b) => a + b, 0) / heat.length) * 1.25)
  const weight =
    reselected || !tracking ? 0.95 : target ? 0.7 : localMotion ? 0.16 : 0.58
  center = {
    x: predicted.x * (1 - weight) + tx * weight,
    y: predicted.y * (1 - weight) + ty * weight,
  }
  tracking = hasSubject
  const symmetric = symmetry / n < 19
  centered =
    symmetric &&
    (!tracking || centered || Math.hypot(center.x - 0.5, center.y - 0.5) < 0.08)
  const ax = (aimX = centered ? 0.5 : aimAxis(center.x, aimX)),
    ay = (aimY = centered ? 0.5 : aimAxis(center.y, aimY))
  const dx = center.x - ax,
    dy = center.y - ay
  const aligned = (compositionAligned =
    Math.hypot(dx, dy) < (compositionAligned ? 0.14 : 0.095))
  const tilt = slopeWeight ? slope / slopeWeight : 0
  const lighting = sum / n,
    clipped = light / n,
    shadow = dark / n,
    detail = sharp / n,
    movement = motion / n,
    sky = topBlue / n > 0.12
  const subject =
    label === 'person'
      ? 'Portrait'
      : ['car', 'truck', 'bus', 'motorcycle'].includes(label)
        ? 'Automotive'
        : ['cat', 'dog', 'bird', 'horse', 'bear', 'elephant'].includes(label)
          ? 'Wildlife'
          : ['banana', 'apple', 'sandwich', 'pizza', 'cake', 'orange'].includes(
                label,
              )
            ? 'Food'
            : label
  const classes: [RegExp, string][] = [
    [
      /mountain|alp|volcano|cliff|valley|lakeside|seashore|geyser|promontory|sandbar/,
      'Landscape',
    ],
    [
      /palace|monastery|church|mosque|castle|tower|bridge|dome|skyscraper/,
      'Architecture',
    ],
    [/restaurant|kitchen|bedroom|library|theater|cinema/, 'Indoor'],
    [/racer|convertible|sports car|limousine|pickup/, 'Automotive'],
    [/jellyfish|butterfly|ladybug|bee|dragonfly/, 'Macro'],
    [/ballplayer|ski|racket|basketball|football/, 'Sports'],
    [/microphone|guitar|stage|spotlight/, 'Performance'],
    [/plate|dish|loaf|pizza|salad|custard|ice cream/, 'Food'],
    [/streetcar|traffic light|cab|bus/, 'Street'],
    [/fountain|dam|breakwater|waterfall/, 'Water'],
  ]
  const category =
    classes.find(([rx]) => rx.test(String(m.sceneClass).toLowerCase()))?.[1] ||
    ''
  const scene =
    lighting < 53
      ? 'Low light'
      : subject ||
        category ||
        (sky
          ? 'Open sky'
          : red > blue * 1.23
            ? 'Warm light'
            : green > red * 1.13 && green > blue * 1.12
              ? 'Foliage'
              : symmetric
                ? 'Symmetric scene'
                : 'Mixed light')
  const profile =
    lighting < 53
      ? 'F800N Night Film'
      : subject === 'Portrait'
        ? 'Neutral Portrait'
        : subject === 'Automotive'
          ? 'Automotive Editorial'
          : sky || scene === 'Landscape' || scene === 'Water'
            ? 'F160C Cool Landscape'
            : scene === 'Architecture'
              ? 'Cool Architecture'
              : scene === 'Foliage'
                ? 'Rich Forest'
                : scene === 'Warm light'
                  ? 'F400N Neutral Film'
                  : 'Clean Studio'
  const guide =
    movement > 18
      ? 'Hold Still'
      : clipped > 0.15
        ? 'Lower Exposure'
        : priority === 'Quality' && m.zoom > 2
          ? 'Zoom Out Slightly'
          : Math.abs(tilt) > 0.18
            ? 'Keep Camera Level'
            : !aligned
              ? Math.abs(dx) > Math.abs(dy)
                ? dx > 0
                  ? 'Move Right'
                  : 'Move Left'
                : dy > 0
                  ? 'Tilt Down'
                  : 'Tilt Up'
              : area > 0 && area < 0.075
                ? 'Zoom In More'
                : area > 0.65
                  ? 'Step Back'
                  : 'Hold Framing'
  if (last === guide) streak++
  else {
    last = guide
    streak = 1
  }
  if (streak >= 2 || !accepted || (m.fast && reselected)) accepted = guide
  const unit = (x: number) => Math.max(0, Math.min(1, x)),
    placement = unit(1 - Math.hypot(dx, dy) * 2),
    exposure = unit(1 - clipped * 2.4 - shadow * 0.85),
    sharpness = unit(detail / 24),
    stability = unit(1 - movement / 36),
    level = unit(1 - Math.abs(tilt) * 1.5),
    color = unit(1 - Math.abs(red - blue) / (n * 255)),
    clean = unit(
      1 - heat.filter((x) => x > heat[winner] * 0.6).length / heat.length,
    ),
    lightBalance = unit(1 - Math.abs(lighting - 124) / 164),
    framing = area
      ? unit(1 - Math.max(0, 0.12 - area) * 3 - Math.max(0, area - 0.65))
      : placement
  const components = {
      placement,
      framing,
      lightBalance,
      exposure,
      sharpness,
      color,
      background: clean,
      horizon: level,
      stability,
      balance: (placement + level) / 2,
    },
    quality =
      exposure * 0.32 +
      sharpness * 0.25 +
      stability * 0.21 +
      color * 0.12 +
      unit(1 - (m.zoom - 1) * 0.095) * 0.1,
    compose =
      placement * 0.25 +
      framing * 0.16 +
      clean * 0.13 +
      level * 0.1 +
      lightBalance * 0.14 +
      color * 0.07 +
      exposure * 0.15
  const score = Math.round(
    100 *
      (priority === 'Quality'
        ? quality
        : priority === 'Balanced'
          ? (quality + compose) / 2
          : compose),
  )
  const suggested = {
    exposure: clipped > 0.08 ? -0.32 : lighting < 70 ? 0.27 : 0,
    temperature: Math.max(
      -0.07,
      Math.min(0.07, ((blue - red) / (n * 255)) * 0.22),
    ),
    highlights: clipped > 0.06 ? -0.16 : 0,
    shadows: shadow > 0.18 ? 0.12 : 0,
    contrast: lightBalance < 0.6 ? 0.96 : 1,
    saturation: color < 0.65 ? 0.96 : 1,
    ratio:
      scene === 'Portrait'
        ? '2:3'
        : scene === 'Landscape'
          ? '16:9'
          : scene === 'Architecture'
            ? '4:3'
            : '3:4',
  }
  const reason =
    clipped > 0.12
      ? 'Lower highlights preserve bright detail.'
      : symmetric
        ? 'Centered framing emphasizes symmetry.'
        : area && area < 0.075
          ? 'A tighter frame gives the subject more space in the image.'
          : 'A thirds intersection balances the subject with the surrounding space.'
  self.postMessage(
    {
      hasSubject,
      targetBox: target
        ? { width: target.width, height: target.height }
        : undefined,
      components,
      flow,
      noise,
      metered,
      suggested,
      center,
      ax,
      ay,
      aligned,
      guide: accepted,
      score,
      scene,
      profile,
      reason,
      detail,
      movement,
      lighting,
      clipped,
      shadow,
      tilt,
      bins,
      wave,
      vectors,
      parade,
      overlay,
      w,
      h,
      area,
      label,
    },
    [wave.buffer, vectors.buffer, parade.buffer, overlay.buffer] as any,
  )
}
