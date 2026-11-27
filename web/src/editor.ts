import {
  layerTools,
  images,
  composite,
  type Layer,
  type Curves,
  type Patch,
} from './layers'
import { read, write, erase, migrateAsset } from './vault'
import { interpret } from './assistant'
import { baseGrade, crop, profiles, surface, blobOf, type Grade } from './core'
import { Renderer } from './render'
import {
  panel,
  el,
  range,
  select,
  button,
  toggle,
  entry,
  file,
  body,
  sheet,
  say,
} from './ui'
import { put, share, type Item } from './store'
import { parseCube, type Cube } from './grade'
const initial = {
  ...baseGrade,
  layers: [] as Layer[],
  curves: {} as Curves,
  patches: [] as Patch[],
  rotation: 0,
  angle: 0,
  crop: 1,
  x: 0.5,
  y: 0.5,
  aspect: 0,
  perspective: 0,
  mask: 'Off',
  maskX: 0.5,
  maskY: 0.5,
  maskSize: 0.38,
  maskEV: 0,
  watermark: '',
  size: 0,
  cubeText: '',
  maskPNG: '',
  brush: [] as number[][],
}
type Edit = typeof initial
export const adjustments: [keyof Grade, string, number, number][] = [
  ['intensity', 'Profile intensity', 0, 1],
  ['exposure', 'Exposure (EV)', -3, 3],
  ['contrast', 'Contrast', 0.4, 1.8],
  ['highlights', 'Highlights', -0.6, 0.6],
  ['shadows', 'Shadows', -0.6, 0.6],
  ['whites', 'Whites', -0.5, 0.5],
  ['blacks', 'Blacks', -0.5, 0.5],
  ['temperature', 'Temperature', -0.25, 0.25],
  ['tint', 'Tint', -0.2, 0.2],
  ['saturation', 'Saturation', 0, 2],
  ['vibrance', 'Vibrance', -0.7, 0.7],
  ['hue', 'Hue', -180, 180],
  ['red', 'Red gain', 0.5, 1.5],
  ['green', 'Green gain', 0.5, 1.5],
  ['blue', 'Blue gain', 0.5, 1.5],
  ['gamma', 'Midtone curve', 0.4, 2],
  ['vignette', 'Vignette', 0, 1],
  ['grain', 'Grain', 0, 0.18],
  ['bloom', 'Highlight bloom', 0, 1],
  ['sharpness', 'Edge sharpening', 0, 2],
  ['denoise', 'Edge-aware smoothing', 0, 1],
  ['chromaNoise', 'Chroma noise reduction', 0, 1],
  ['clarity', 'Local contrast', 0, 1],
  ['texture', 'Texture', 0, 1],
  ['halation', 'Red halation', 0, 1],
  ['dehaze', 'Dehaze', 0, 1],
  ['curveLow', 'Luma curve · shadows', -0.5, 0.5],
  ['curveHigh', 'Luma curve · highlights', -0.5, 0.5],
  ['redCurve', 'Red curve · midpoint', -0.35, 0.35],
  ['greenCurve', 'Green curve · midpoint', -0.35, 0.35],
  ['blueCurve', 'Blue curve · midpoint', -0.35, 0.35],
  ['selectHue', 'Selective HSL · hue', 0, 360],
  ['selectWidth', 'Hue range', 5, 120],
  ['selectSat', 'Selective saturation', -1, 1],
  ['selectLight', 'Selective luminance', -0.4, 0.4],
  ['shadowHue', 'Shadow wheel · hue', 0, 360],
  ['shadowTone', 'Shadow wheel · strength', 0, 0.3],
  ['highlightHue', 'Highlight wheel · hue', 0, 360],
  ['highlightTone', 'Highlight wheel · strength', 0, 0.3],
]
async function decode(blob: Blob) {
  const img = new Image(),
    url = URL.createObjectURL(blob)
  img.src = url
  try {
    await img.decode()
    return img
  } finally {
    URL.revokeObjectURL(url)
  }
}
function render(
  img: HTMLImageElement,
  r: Renderer,
  out: HTMLCanvasElement,
  e: Edit,
  max: number,
  cube?: Cube,
  segment?: HTMLImageElement,
) {
  const ratio = e.aspect || img.naturalWidth / img.naturalHeight,
    rc = crop(img.naturalWidth, img.naturalHeight, ratio, e.crop),
    side = Math.min(max || Infinity, Math.max(rc.w, rc.h)),
    w = side * Math.min(1, ratio),
    h = side * Math.min(1, 1 / ratio)
  r.draw(
    img,
    img.naturalWidth,
    img.naturalHeight,
    { ratio, zoom: e.crop, x: e.x, y: e.y, grade: e, squeeze: 1, cube },
    w,
    h,
  )
  const turn = e.rotation % 180 !== 0
  out.width = turn ? r.canvas.height : r.canvas.width
  out.height = turn ? r.canvas.width : r.canvas.height
  const ctx = out.getContext('2d')!
  ctx.save()
  ctx.translate(out.width / 2, out.height / 2)
  ctx.rotate(((e.rotation + e.angle) * Math.PI) / 180)
  if (e.angle) {
    const a = (Math.abs(e.angle) * Math.PI) / 180,
      s = Math.cos(a) + Math.max(w / h, h / w) * Math.sin(a)
    ctx.scale(s, s)
  }
  const W = r.canvas.width,
    H = r.canvas.height
  if (e.perspective) {
    for (let y = 0; y < H; y++) {
      const factor = 1 + e.perspective * (y / H - 0.5)
      ctx.drawImage(
        r.canvas,
        0,
        y,
        W,
        1,
        (-W * factor) / 2,
        y - H / 2,
        W * factor,
        1,
      )
    }
  } else ctx.drawImage(r.canvas, -W / 2, -H / 2)
  ctx.restore()
  if (e.mask !== 'Off' && e.maskEV) {
    const m = surface(out.width, out.height),
      mc = m.getContext('2d')!,
      x = e.maskX * out.width,
      y = e.maskY * out.height,
      rad = e.maskSize * Math.max(out.width, out.height)
    mc.fillStyle = '#fff'
    if (['Subject', 'Background'].includes(e.mask) && segment) {
      if (e.mask === 'Background') {
        mc.fillRect(0, 0, m.width, m.height)
        mc.globalCompositeOperation = 'destination-out'
      }
      mc.drawImage(segment, 0, 0, m.width, m.height)
      mc.globalCompositeOperation = 'source-over'
    } else if (e.mask === 'Brush') {
      for (const [xx, yy] of e.brush) {
        mc.beginPath()
        mc.arc(xx * out.width, yy * out.height, rad * 0.16, 0, Math.PI * 2)
        mc.fill()
      }
    } else {
      const gr =
        e.mask === 'Radial'
          ? mc.createRadialGradient(x, y, 0, x, y, rad)
          : mc.createLinearGradient(x - rad, y, x + rad, y)
      gr.addColorStop(0, 'white')
      gr.addColorStop(1, 'transparent')
      mc.fillStyle = gr
      mc.fillRect(0, 0, m.width, m.height)
    }
    mc.globalCompositeOperation = 'source-in'
    mc.fillStyle = e.maskEV > 0 ? 'white' : 'black'
    mc.fillRect(0, 0, m.width, m.height)
    ctx.globalAlpha = Math.abs(e.maskEV)
    ctx.globalCompositeOperation = e.maskEV > 0 ? 'screen' : 'multiply'
    ctx.drawImage(m, 0, 0)
    ctx.globalAlpha = 1
    ctx.globalCompositeOperation = 'source-over'
  }
  if (e.watermark) {
    ctx.font = Math.max(12, out.width * 0.023) + 'px sans-serif'
    ctx.fillStyle = '#fff'
    ctx.shadowBlur = 4
    ctx.shadowColor = '#000'
    ctx.textAlign = 'right'
    ctx.fillText(e.watermark, out.width * 0.97, out.height * 0.96)
  }
}
async function decodeMask(src: string) {
  if (!src) return undefined
  const im = new Image()
  im.src = src
  await im.decode()
  return im
}
export async function edited(
  item: Item,
  format = 'image/jpeg',
  quality = 0.96,
  override?: Partial<Edit>,
) {
  const img = await decode(item.blob),
    r = new Renderer(surface(1, 1)),
    out = surface(1, 1),
    e = { ...initial, ...item.edit, ...override }
  try {
    const layers = await images(e.layers)
    try {
      render(
        img,
        r,
        out,
        e,
        e.size,
        e.cubeText ? parseCube(e.cubeText) : undefined,
        await decodeMask(e.maskPNG),
      )
      composite(out, e.layers, e.curves, e.patches, layers)
      return await blobOf(out, format, quality)
    } finally {
      layers.forEach((v) => v.close())
    }
  } finally {
    r.destroy()
  }
}
export async function editor(item: Item, onSave: () => void) {
  const img = await decode(item.blob)
  const draftKey = 'photo:' + item.id,
    draft = await read<Edit>('revisions', draftKey)
  let e = structuredClone({ ...initial, ...item.edit, ...draft }),
    cube = e.cubeText ? parseCube(e.cubeText) : undefined,
    history: Edit[] = [structuredClone(e)],
    index = 0,
    compare = false
  const bitmaps = await images(e.layers)
  let retouch = 'Off',
    radius = 0.025,
    command = ''
  const storeDraft = () =>
    write('revisions', draftKey, structuredClone(e)).catch(say)
  let segment = await decodeMask(e.maskPNG)
  const r = new Renderer(surface(1, 1)),
    out = surface(1, 1)
  out.className = 'viewer'
  let raf = 0
  const cleanup = () => {
    cancelAnimationFrame(raf)
    bitmaps.forEach((v) => v.close())
    r.destroy()
  }
  sheet.addEventListener('close', cleanup, { once: true })
  const redraw = () => {
    cancelAnimationFrame(raf)
    raf = requestAnimationFrame(() => {
      render(
        img,
        r,
        out,
        compare ? initial : e,
        750,
        compare ? undefined : cube,
        segment,
      )
      if (!compare) composite(out, e.layers, e.curves, e.patches, bitmaps)
    })
  }
  const commit = () => {
    if (JSON.stringify(history[index]) === JSON.stringify(e)) return
    void storeDraft()
    history.splice(index + 1)
    history.push(structuredClone(e))
    index++
    if (history.length > 50) {
      history.shift()
      index--
    }
  }
  function ui() {
    const b = panel('Edit photograph')
    b.append(out)
    const bar = el('div')
    bar.className = 'chips'
    b.append(bar)
    bar.append(
      button('Undo', () => {
        if (index > 0) {
          e = structuredClone(history[--index])
          void storeDraft()
          ui()
        }
      }),
      button('Redo', () => {
        if (index < history.length - 1) {
          e = structuredClone(history[++index])
          void storeDraft()
          ui()
        }
      }),
      button('Rotate 90°', () => {
        e.rotation = (e.rotation + 90) % 360
        commit()
        ui()
      }),
      button('Reset all', () => {
        e = structuredClone(initial)
        commit()
        ui()
      }),
      button('Copy adjustments', async () => {
        await write('assets', 'lumora.edit', JSON.stringify(e))
        say('Adjustments copied')
      }),
      button('Paste adjustments', async () => {
        e = {
          ...initial,
          ...JSON.parse((await migrateAsset('lumora.edit')) || '{}'),
        }
        for (const [id, im] of await images(e.layers)) {
          bitmaps.get(id)?.close()
          bitmaps.set(id, im)
        }
        segment = await decodeMask(e.maskPNG)
        commit()
        ui()
      }),
    )
    toggle(b, 'Compare original', compare, (v) => {
      compare = v
      redraw()
    })
    select(b, 'Profile', Object.keys(profiles), e.profile, (v) => {
      e.profile = v
      commit()
      redraw()
    })
    layerTools(b, e.layers, e.curves, bitmaps, commit, redraw)
    const extras = el('details')
    extras.append(el('summary', 'Retouch and editing assistant'))
    b.append(extras)
    select(
      extras,
      'Tap retouch',
      ['Off', 'Clone nearby texture', 'Red-eye'],
      retouch,
      (v) => (retouch = v),
    )
    range(
      extras,
      'Retouch radius',
      radius,
      0.005,
      0.12,
      0.005,
      (v) => (radius = v),
    )
    entry(extras, 'Edit instruction', command, (v) => (command = v))
    extras.append(
      button('Apply instruction', () => {
        const op = interpret(command)
        if (op.kind !== 'grade') throw Error('Choose a photo adjustment')
        if (op.profile !== 'Original') e.profile = op.profile
        for (const key of ['exposure', 'highlights', 'sharpness'] as const)
          if (op[key] !== undefined) e[key] = op[key]!
        commit()
        ui()
      }),
    )
    cube = e.cubeText ? parseCube(e.cubeText) : undefined
    file(b, 'Load .cube LUT', '.cube', async (f) => {
      const text = await f.text()
      cube = parseCube(text)
      e.cubeText = text
      commit()
      redraw()
    })
    for (const [k, label, min, max] of adjustments) {
      if (
        !r.gl &&
        [
          'vignette',
          'grain',
          'bloom',
          'sharpness',
          'denoise',
          'chromaNoise',
          'clarity',
          'texture',
          'halation',
        ].includes(k)
      )
        continue
      const i = range(b, label, Number(e[k]), min, max, 0.01, (v) => {
        Object.assign(e, { [k]: v })
        redraw()
      })
      i.onchange = commit
      i.ondblclick = () => {
        Object.assign(e, { [k]: initial[k] })
        commit()
        ui()
      }
    }
    for (const [k, label, min, max] of [
      ['crop', 'Crop magnification', 1, 6],
      ['x', 'Crop horizontal', 0, 1],
      ['y', 'Crop vertical', 0, 1],
      ['angle', 'Straighten', -20, 20],
      ['perspective', 'Keystone', -0.5, 0.5],
      ['maskSize', 'Mask radius', 0.05, 1],
      ['maskEV', 'Mask dodge / burn', -0.8, 0.8],
    ] as const) {
      const i = range(b, label, e[k], min, max, 0.01, (v) => {
        e[k] = v
        redraw()
      })
      i.onchange = commit
    }
    select(
      b,
      'Crop ratio',
      ['0', '.75', '1', '1.5', '1.77778'],
      String(e.aspect),
      (v) => {
        e.aspect = Number(v)
        commit()
        redraw()
      },
      ['Original', '3:4', 'Square', '3:2', '16:9'],
    )
    select(
      b,
      'Local mask',
      ['Off', 'Radial', 'Linear', 'Brush', 'Subject', 'Background'],
      e.mask,
      async (v) => {
        if (v === 'Subject' || v === 'Background') {
          const vision = await import('./models')
          say('Loading portrait segmentation')
          await vision.models('portrait')
          const scaled = surface(256, (256 * out.height) / out.width)
          scaled
            .getContext('2d')!
            .drawImage(out, 0, 0, scaled.width, scaled.height)
          const mask = await vision.mask(scaled)
          e.maskPNG = mask.toDataURL('image/png')
          segment = await decodeMask(e.maskPNG)
        }
        e.mask = v
        commit()
        ui()
      },
    )
    out.style.touchAction = e.mask === 'Off' ? 'auto' : 'none'
    function stroke(event: PointerEvent) {
      const rect = out.getBoundingClientRect(),
        x = (event.clientX - rect.left) / rect.width,
        y = (event.clientY - rect.top) / rect.height
      e.maskX = x
      e.maskY = y
      if (e.mask === 'Brush') e.brush.push([x, y])
      redraw()
    }
    out.onpointerdown = (ev) => {
      if (retouch !== 'Off') {
        const rect = out.getBoundingClientRect()
        e.patches.push({
          x: (ev.clientX - rect.left) / rect.width,
          y: (ev.clientY - rect.top) / rect.height,
          r: radius,
          mode: retouch,
        })
        commit()
        redraw()
        return
      }
      if (e.mask === 'Off') return
      out.setPointerCapture(ev.pointerId)
      stroke(ev)
    }
    out.onpointermove = (ev) => {
      if (out.hasPointerCapture(ev.pointerId)) stroke(ev)
    }
    out.onpointerup = commit
    entry(b, 'Watermark', e.watermark, (v) => {
      e.watermark = v
      commit()
      redraw()
    })
    entry(
      b,
      'Export long edge (0 = full)',
      String(e.size),
      (v) => {
        e.size = Math.max(0, Number(v) || 0)
        commit()
      },
      'number',
    )
    b.append(
      button('Save adjustments', async () => {
        item.edit = structuredClone(e)
        await put(item)
        await erase('revisions', draftKey)
        sheet.close()
        onSave()
      }),
    )
    redraw()
  }
  ui()
}
