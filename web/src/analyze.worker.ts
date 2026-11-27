let previous: Uint8Array | undefined,
  center = { x: 0.5, y: 0.5 },
  last = '',
  streak = 0,
  accepted = ''
self.onmessage = ({ data: m }) => {
  const { pixels: d, w, h, priority, point, objects } = m,
    n = w * h,
    Y = new Uint8Array(n),
    bins = Array.from({ length: 4 }, () => new Array(64).fill(0)),
    heat = new Float32Array(12 * 9),
    wave = new Uint8ClampedArray(128 * 64 * 4),
    vectors = new Uint8ClampedArray(64 * 64 * 4),
    parade = new Uint8ClampedArray(126 * 64 * 4),
    overlay = new Uint8ClampedArray(n * 4)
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
    ;[v, r, g, b].forEach((a, k) => bins[k][a >> 2]++)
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
    let index = Math.floor((y * 9) / h) * 12 + Math.floor((x * 12) / w)
    heat[index] +=
      (edge + Math.abs(r - b) * 0.12) *
      (0.45 + 0.55 * Math.sin((Math.PI * x) / w) * Math.sin((Math.PI * y) / h))
    let at = (Math.min(63, 63 - (v >> 2)) * 128 + Math.floor((x * 128) / w)) * 4
    wave[at + 1] += 38
    wave[at + 3] = 255
    const vu = Math.max(0, Math.min(63, Math.round(32 + (b - v) * 0.16))),
      vv = Math.max(0, Math.min(63, Math.round(32 - (r - v) * 0.16)))
    at = (vv * 64 + vu) * 4
    vectors[at + 1] += 28
    vectors[at + 3] = 255
    ;[r, g, b].forEach((ch, k) => {
      let p = ((63 - (ch >> 2)) * 126 + k * 42 + Math.floor((x * 42) / w)) * 4
      parade[p + k] += 36
      parade[p + 3] = 255
    })
    let color: number[] | undefined
    if (m.monitors.includes('Zebras') && v > 239 && (x + y) % 8 < 4)
      color = [255, 221, 80, 185]
    if (m.monitors.includes('Clipping') && (v < 10 || v > 247))
      color = v < 10 ? [60, 105, 255, 175] : [255, 65, 60, 175]
    if (m.monitors.includes('Focus peaking') && edge > 62) color = m.peak
    if (m.monitors.includes('False color'))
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
  previous = Y
  let winner = 0
  for (let k = 1; k < heat.length; k++) {
    const bias = (i: number) =>
      point
        ? 1 /
          (0.06 +
            Math.hypot(
              ((i % 12) + 0.5) / 12 - point.x,
              (Math.floor(i / 12) + 0.5) / 9 - point.y,
            ))
        : 1
    if (heat[k] * bias(k) > heat[winner] * bias(winner)) winner = k
  }
  let tx = ((winner % 12) + 0.5) / 12,
    ty = (Math.floor(winner / 12) + 0.5) / 9,
    area = 0,
    label = ''
  if (objects?.length) {
    const ranked = [...objects].sort((a, b) =>
      point
        ? Math.hypot(a.x - point.x, a.y - point.y) -
          Math.hypot(b.x - point.x, b.y - point.y)
        : b.confidence * Math.sqrt(b.area) - a.confidence * Math.sqrt(a.area),
    )
    ;({ x: tx, y: ty, area, label } = ranked[0])
  }
  center = { x: center.x * 0.48 + tx * 0.52, y: center.y * 0.48 + ty * 0.52 }
  const symmetric = symmetry / n < 19,
    ax = symmetric ? 0.5 : center.x < 0.5 ? 1 / 3 : 2 / 3,
    ay = symmetric ? 0.5 : center.y < 0.5 ? 1 / 3 : 2 / 3,
    dx = center.x - ax,
    dy = center.y - ay,
    aligned = Math.hypot(dx, dy) < 0.1,
    tilt = slopeWeight ? slope / slopeWeight : 0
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
  if (streak >= 2 || !accepted) accepted = guide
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
  self.postMessage({
    components,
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
  })
}
