import { button, entry, range, select, toggle, el, file } from './ui'
import { read, write } from './vault'
import { surface, clamp } from './core'
export type Layer = {
  id: string
  kind: string
  text: string
  color: string
  end: string
  blend: GlobalCompositeOperation
  alpha: number
  x: number
  y: number
  size: number
  angle: number
  hidden: boolean
  locked: boolean
  asset?: string
}
export type Curves = Record<string, number[][]>
export type Patch = { x: number; y: number; r: number; mode: string }
const modes = [
  'source-over',
  'multiply',
  'screen',
  'overlay',
  'soft-light',
  'hard-light',
  'color-dodge',
  'color-burn',
  'darken',
  'lighten',
  'difference',
  'hue',
  'saturation',
  'color',
  'luminosity',
]
export function curveValue(points: number[][], v: number) {
  const hi = points.findIndex((p) => p[0] >= v)
  if (hi < 0) return points.at(-1)![1]
  if (!hi) return points[0][1]
  const [x, y] = points[hi - 1],
    [u, z] = points[hi]
  return y + ((z - y) * (v - x)) / Math.max(0.00001, u - x)
}
export async function images(layers: Layer[]) {
  const map = new Map<string, ImageBitmap>()
  for (const layer of layers) {
    if (!layer.asset || map.has(layer.asset)) continue
    const blob = await read<Blob>('assets', layer.asset)
    if (blob) map.set(layer.asset, await createImageBitmap(blob))
  }
  return map
}
export function composite(
  canvas: HTMLCanvasElement,
  layers: Layer[],
  curves: Curves,
  patches: Patch[],
  bitmaps: Map<string, ImageBitmap>,
) {
  const ctx = canvas.getContext('2d')!,
    w = canvas.width,
    h = canvas.height
  if (Object.keys(curves).length) {
    const luts = ['Master', 'Red', 'Green', 'Blue'].map((k) =>
      Uint8Array.from({ length: 256 }, (_, n) =>
        Math.round(
          255 *
            curveValue(
              curves[k] || [
                [0, 0],
                [1, 1],
              ],
              n / 255,
            ),
        ),
      ),
    )
    const image = ctx.getImageData(0, 0, w, h)
    for (let i = 0; i < image.data.length; i += 4)
      for (let c = 0; c < 3; c++)
        image.data[i + c] = luts[c + 1][luts[0][image.data[i + c]]]
    ctx.putImageData(image, 0, 0)
  }
  for (const p of patches) {
    const r = Math.max(1, Math.round(Math.min(w, h) * p.r)),
      x = Math.max(0, Math.floor(w * p.x - r)),
      y = Math.max(0, Math.floor(h * p.y - r)),
      bw = Math.min(2 * r + 1, w - x),
      bh = Math.min(2 * r + 1, h - y)
    if (bw <= 0 || bh <= 0) continue
    const dest = ctx.getImageData(x, y, bw, bh),
      source = ctx.getImageData(
        clamp(x + (x + r * 2 + bw < w ? 2 * r : -2 * r), 0, w - bw),
        y,
        bw,
        bh,
      )
    for (let j = 0; j < bh; j++)
      for (let i = 0; i < bw; i++) {
        const k = (j * bw + i) * 4,
          a = clamp(
            (1 - Math.hypot(x + i - w * p.x, y + j - h * p.y) / r) * 4,
            0,
            1,
          )
        if (p.mode === 'Red-eye') {
          const g = dest.data[k + 1],
            b = dest.data[k + 2]
          if (dest.data[k] > 1.25 * Math.max(g, b))
            dest.data[k] += ((g + b) / 2 - dest.data[k]) * a
        } else
          for (let c = 0; c < 3; c++)
            dest.data[k + c] += (source.data[k + c] - dest.data[k + c]) * a
      }
    ctx.putImageData(dest, x, y)
  }
  for (const l of layers) {
    if (l.hidden) continue
    ctx.save()
    ctx.globalCompositeOperation = l.blend
    ctx.globalAlpha = l.alpha
    ctx.translate(w * l.x, h * l.y)
    ctx.rotate((l.angle * Math.PI) / 180)
    const width = w * l.size
    ctx.fillStyle = l.color
    if (l.kind === 'Text') {
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.font = Math.max(1, width * 0.12) + 'px system-ui'
      ctx.fillText(l.text, 0, 0)
    } else if (l.kind === 'Image') {
      const im = bitmaps.get(l.asset || '')
      if (im) {
        const height = (width * im.height) / im.width
        ctx.drawImage(im, -width / 2, -height / 2, width, height)
      }
    } else {
      if (l.kind === 'Gradient') {
        const grad = ctx.createLinearGradient(-width / 2, 0, width / 2, 0)
        grad.addColorStop(0, l.color)
        grad.addColorStop(1, l.end)
        ctx.fillStyle = grad
      }
      ctx.fillRect(-width / 2, (-h * l.size) / 2, width, h * l.size)
    }
    ctx.restore()
  }
}
export function layerTools(
  root: HTMLElement,
  layers: Layer[],
  curves: Curves,
  bitmaps: Map<string, ImageBitmap>,
  save: () => void,
  refresh: () => void,
) {
  const section = el('details')
  section.append(el('summary', 'Layers and point curves'))
  root.append(section)
  const tools = el('div')
  section.append(tools)
  let active = layers.at(-1)?.id,
    channel = 'Master'
  const make = (kind: string) => ({
    id: crypto.randomUUID(),
    kind,
    text: 'Title',
    color: '#ffffff',
    end: '#000000',
    blend: 'source-over' as GlobalCompositeOperation,
    alpha: 1,
    x: 0.5,
    y: 0.5,
    size: 1,
    angle: 0,
    hidden: false,
    locked: false,
  })
  function update() {
    save()
    refresh()
    draw()
  }
  function draw() {
    tools.replaceChildren()
    for (const k of ['Text', 'Color', 'Gradient'])
      tools.append(
        button('Add ' + k.toLowerCase() + ' layer', () => {
          const l = make(k)
          layers.push(l)
          active = l.id
          update()
        }),
      )
    file(tools, 'Add image layer', 'image/*', async (f) => {
      const l = make('Image'),
        id = crypto.randomUUID()
      await write('assets', id, f)
      bitmaps.set(id, await createImageBitmap(f))
      layers.push({ ...l, asset: id })
      active = l.id
      update()
    })
    if (layers.length) {
      select(
        tools,
        'Selected layer',
        layers.map((l) => l.id),
        active || '',
        (v) => {
          active = v
          draw()
        },
        layers.map((l, i) => i + 1 + ' · ' + l.kind),
      )
      const l = layers.find((l) => l.id === active) || layers.at(-1)!
      toggle(tools, 'Hide layer', l.hidden, (v) => {
        l.hidden = v
        update()
      })
      toggle(tools, 'Lock layer', l.locked, (v) => {
        l.locked = v
        update()
      })
      if (!l.locked) {
        if (l.kind === 'Text')
          entry(tools, 'Layer text', l.text, (v) => {
            l.text = v
            update()
          })
        if (l.kind !== 'Image')
          entry(
            tools,
            'Layer color',
            l.color,
            (v) => {
              l.color = v
              update()
            },
            'color',
          )
        if (l.kind === 'Gradient')
          entry(
            tools,
            'Gradient end',
            l.end,
            (v) => {
              l.end = v
              update()
            },
            'color',
          )
        select(tools, 'Blend mode', modes, l.blend, (v) => {
          l.blend = v as GlobalCompositeOperation
          update()
        })
        for (const [key, min, max] of [
          ['alpha', 0, 1],
          ['x', 0, 1],
          ['y', 0, 1],
          ['size', 0.01, 3],
          ['angle', -180, 180],
        ] as const) {
          const input = range(
            tools,
            'Layer ' + key,
            l[key],
            min,
            max,
            0.01,
            (v) => {
              l[key] = v
              refresh()
            },
          )
          input.onchange = save
        }
        for (const action of ['Raise', 'Lower', 'Duplicate', 'Delete'])
          tools.append(
            button(action + ' layer', () => {
              const pos = layers.indexOf(l)
              if (action === 'Duplicate') {
                const copy = { ...l, id: crypto.randomUUID() }
                layers.splice(pos + 1, 0, copy)
                active = copy.id
              } else {
                layers.splice(pos, 1)
                if (action !== 'Delete')
                  layers.splice(
                    clamp(
                      pos + (action === 'Raise' ? 1 : -1),
                      0,
                      layers.length,
                    ),
                    0,
                    l,
                  )
                active = action === 'Delete' ? layers.at(-1)?.id : l.id
              }
              update()
            }),
          )
      }
    }
    select(
      tools,
      'Curve channel',
      ['Master', 'Red', 'Green', 'Blue'],
      channel,
      (v) => {
        channel = v
        draw()
      },
    )
    const graph = surface(256, 100)
    graph.style.cssText =
      'width:100%;max-width:350px;background:#202024;touch-action:none'
    tools.append(graph)
    const points = structuredClone(
      curves[channel] || [
        [0, 0],
        [1, 1],
      ],
    )
    let selected = -1
    function paint() {
      const g = graph.getContext('2d')!
      g.clearRect(0, 0, 256, 100)
      g.strokeStyle = 'white'
      g.fillStyle = '#b7a5ff'
      g.beginPath()
      points.forEach(([x, y]) => g.lineTo(x * 255, 99 - y * 99))
      g.stroke()
      for (const [x, y] of points) {
        g.beginPath()
        g.arc(x * 255, 99 - y * 99, 4, 0, Math.PI * 2)
        g.fill()
      }
    }
    function pos(e: PointerEvent) {
      const r = graph.getBoundingClientRect()
      return [
        clamp((e.clientX - r.left) / r.width, 0, 1),
        clamp(1 - (e.clientY - r.top) / r.height, 0, 1),
      ]
    }
    graph.onpointerdown = (e) => {
      const [x, y] = pos(e)
      selected = points.findIndex((p) => Math.abs(p[0] - x) < 0.04)
      if (selected < 0) {
        const pt = [x, y]
        points.push(pt)
        points.sort((a, b) => a[0] - b[0])
        selected = points.indexOf(pt)
      }
      graph.setPointerCapture(e.pointerId)
      graph.onpointermove!(e)
    }
    graph.onpointermove = (e) => {
      if (selected < 0) return
      const [x, y] = pos(e)
      points[selected] = [
        selected === 0
          ? 0
          : selected === points.length - 1
            ? 1
            : clamp(
                x,
                points[selected - 1][0] + 0.001,
                points[selected + 1][0] - 0.001,
              ),
        y,
      ]
      curves[channel] = points
      paint()
      refresh()
    }
    graph.onpointerup = graph.onpointercancel = () => {
      selected = -1
      save()
    }
    tools.append(
      button('Reset channel curve', () => {
        delete curves[channel]
        update()
      }),
    )
    paint()
  }
  draw()
}
