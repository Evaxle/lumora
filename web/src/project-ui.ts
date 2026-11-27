import { surface, clamp, type Prefs } from './core'
import {
  button,
  el,
  entry,
  file,
  range,
  select,
  toggle,
  panel,
  sheet,
  say,
} from './ui'
import {
  fresh,
  clip,
  lengthOf,
  saveProject,
  version,
  validateProject,
  mediaList,
  listProjects,
  sourceTime,
  evaluate,
  addKey,
  split,
  type Clip,
  type Project,
  type Property,
  type Ease,
} from './project'
import { read, write, erase } from './vault'
import { share, put, type Item } from './store'
import { enqueue, queuePanel } from './jobs'
import { interpret } from './assistant'
import { Composition } from './timeline-render'
import { Reader } from './frame-reader'
const properties: Record<Property, [number, number, number]> = {
  x: [-1, 2, 0.005],
  y: [-1, 2, 0.005],
  scale: [0.05, 8, 0.01],
  rotation: [-180, 180, 0.5],
  opacity: [0, 1, 0.01],
  speed: [0.025, 8, 0.005],
  volume: [0, 3, 0.01],
  exposure: [-3, 3, 0.05],
  saturation: [0, 2, 0.01],
  blur: [0, 32, 0.25],
}
async function asClip(item: Item) {
  const type = item.blob.type.startsWith('video/')
    ? 'Video'
    : item.blob.type.startsWith('audio/')
      ? 'Audio'
      : 'Image'
  let length = 3
  if (type !== 'Image') {
    const r = new Reader(item.blob)
    try {
      await r.open(160)
      length = r.duration
      if (!Number.isFinite(length) || length <= 0)
        throw Error('Could not determine source duration')
    } finally {
      await r.close()
    }
  }
  return clip(type, item.name, item.id, length)
}
async function archive(p: Project, assets: Map<number, Item>) {
  const { zipSync, strToU8 } = await import('fflate'),
    files: Record<string, Uint8Array> = {},
    info = []
  let size = 0
  for (const id of new Set(p.clips.map((c) => c.asset).filter((n) => n >= 0))) {
    const i = assets.get(id)
    if (!i) throw Error('Missing original asset')
    size += i.blob.size
    if (size > 150e6)
      throw Error(
        'Project exceeds in-memory archive budget. Export individual sources.',
      )
    files['media/' + id] = new Uint8Array(await i.blob.arrayBuffer())
    info.push({ id, name: i.name, type: i.blob.type })
  }
  files['project.json'] = strToU8(JSON.stringify({ project: p, assets: info }))
  const bytes = zipSync(files, { level: 0 })
  await share([
    {
      name: 'Lumora-project.zip',
      blob: new Blob([new Uint8Array(bytes)], { type: 'application/zip' }),
    },
  ])
}
async function restore(f: File) {
  if (f.size > 150e6) throw Error('Archive exceeds memory budget')
  const { unzipSync, strFromU8 } = await import('fflate')
  let total = 0
  const files = unzipSync(new Uint8Array(await f.arrayBuffer()), {
      filter: (x) => {
        total += x.originalSize
        if (total > 155e6) throw Error('Archive exceeds expanded size budget')
        return true
      },
    }),
    data = JSON.parse(strFromU8(files['project.json'])),
    p = validateProject(data.project)
  const map = new Map<number, number>()
  for (const a of data.assets) {
    if (!files['media/' + a.id]) throw Error('Incomplete media archive')
  }
  for (const a of data.assets) {
    const blob = new Blob([new Uint8Array(files['media/' + a.id])], {
      type: a.type,
    })
    map.set(
      a.id,
      Number(await put({ blob, name: String(a.name), date: Date.now() })),
    )
  }
  for (const c of p.clips) if (c.asset >= 0) c.asset = map.get(c.asset)!
  p.id = crypto.randomUUID()
  await saveProject(p)
  return p
}
export async function library(p: Prefs) {
  const b = panel('Media projects')
  const projects = (await listProjects()).sort(
    (a, b) => b.modified - a.modified,
  )
  b.append(
    button('New project', async () => {
      const project = fresh(p)
      await saveProject(project)
      await timeline(project, p)
    }),
    button('Render queue', queuePanel),
  )
  file(b, 'Restore project archive', '.zip', async (f) =>
    timeline(await restore(f), p),
  )
  for (const project of projects) {
    const row = el('div')
    row.className = 'chips'
    row.append(
      button(project.name, () => timeline(project, p)),
      button('Duplicate', async () => {
        await saveProject({
          ...structuredClone(project),
          id: crypto.randomUUID(),
          name: project.name + ' copy',
        })
        await library(p)
      }),
      button('Delete project', async () => {
        if (confirm('Delete this project recipe? Gallery sources are kept.')) {
          await erase('projects', project.id)
          await library(p)
        }
      }),
    )
    b.append(row)
  }
}
export async function projectFrom(item: Item, p: Prefs) {
  const assets = await mediaList(),
    project = fresh(p, item.name)
  project.clips = [await asClip(item)]
  if (project.clips[0].kind === 'Video' && p.slowFactor !== 1) {
    project.clips[0].value.speed = 1 / p.slowFactor
    project.clips[0].length *= p.slowFactor
  }
  project.source = item.id
  if (item.meta?.width && item.meta?.height) {
    project.height = p.videoNeural ? p.exportHeight : Number(item.meta.height)
    project.width =
      Math.round(
        (project.height * Number(item.meta.width)) /
          Number(item.meta.height) /
          2,
      ) * 2
  }
  await saveProject(project)
  await timeline(project, p, assets)
}
export async function timeline(
  p: Project,
  prefs: Prefs,
  assets = undefined as Map<number, Item> | undefined,
) {
  assets ??= await mediaList()
  let active = p.clips[0]?.id || '',
    time = 0,
    zoom = 1,
    snap = true,
    magnetic = true,
    category = 'Timeline',
    comp = new Composition(p, assets, 480),
    playing = false,
    epoch = 0,
    chain = Promise.resolve(),
    pending = Promise.resolve(),
    clipboard: Clip | undefined,
    prop: Property = 'x',
    ease: Ease = 'Linear',
    c1 = 0.2,
    c2 = 0.8,
    command = '',
    cleanup = false
  const history: Project[] = [],
    future: Project[] = []
  let checkpoint = structuredClone(p)
  const saveStatus = el('small', 'Saved locally')
  let saveNumber = 0
  function save() {
    if (JSON.stringify(checkpoint) !== JSON.stringify(p)) {
      history.push(checkpoint)
      if (history.length > 40) history.shift()
      future.length = 0
      checkpoint = structuredClone(p)
    }
    const snapshot = structuredClone(p)
    const n = ++saveNumber
    saveStatus.textContent = 'Saving…'
    pending = saveProject(snapshot)
      .then(() => {
        if (n === saveNumber) saveStatus.textContent = 'Saved locally'
      })
      .catch((e) => {
        saveStatus.textContent = 'Save failed'
        say(e)
      })
    return pending
  }
  let sound: AudioContext | undefined
  const stopSound = () => {
    void sound?.close().catch(() => {})
    sound = undefined
  }
  const close = () => {
    playing = false
    stopSound()
    cleanup = true
    epoch++
    chain.finally(() => comp.close())
    sheet.removeEventListener('close', close)
  }
  sheet.addEventListener('close', close, { once: true })
  const view = surface(480, 270),
    inspector = el('small'),
    stamp = el('output')
  view.className = 'viewer'
  const playhead = el('input')
  playhead.type = 'range'
  playhead.setAttribute('aria-label', 'Project playhead')
  const show = () => {
    const token = ++epoch
    chain = chain
      .catch(() => {})
      .then(async () => {
        if (cleanup || token !== epoch) return
        const edge = 480
        view.width = Math.max(
          16,
          Math.round(edge * Math.min(1, p.width / p.height)),
        )
        view.height = Math.max(
          16,
          Math.round(edge * Math.min(1, p.height / p.width)),
        )
        await comp.draw(view, time)
        if (token === epoch) {
          inspector.textContent = comp.inspection
          stamp.textContent =
            time.toFixed(3) + ' / ' + lengthOf(p).toFixed(3) + ' s'
          playhead.value = String(time)
        }
      })
      .catch(say)
    return chain
  }
  const move = (v: number) => {
    time = clamp(v, 0, Math.max(0, lengthOf(p) - 0.000001))
    return show()
  }
  async function play() {
    if (playing) {
      playing = false
      stopSound()
      return
    }
    playing = true
    const at = time >= lengthOf(p) - 1 / p.fps ? 0 : time
    let start = performance.now()
    if (
      p.audio &&
      p.clips.some((c) => !c.muted && ['Video', 'Audio'].includes(c.kind))
    ) {
      const ac = new AudioContext()
      sound = ac
      try {
        await ac.resume()
        await comp.prepareAudio(prefs.renderBudget * 1048576)
        const end = lengthOf(p),
          size = Math.min(end - at, 1)
        if (comp.audio.size && size > 0) {
          const head = await comp.mix(at, size)
          if (!playing || cleanup || ac.state === 'closed') return
          const t0 = ac.currentTime + 0.05
          const schedule = (b: AudioBuffer, t: number) => {
            const n = ac.createBufferSource()
            n.buffer = b
            n.connect(ac.destination)
            n.start(Math.max(ac.currentTime, t))
          }
          schedule(head, t0)
          start = performance.now() + 50
          void (async () => {
            for (let u = at + size; u < end && playing && sound === ac; u++) {
              while (
                playing &&
                sound === ac &&
                t0 + u - at - ac.currentTime > 2
              )
                await new Promise((ok) => setTimeout(ok, 100))
              if (!playing || sound !== ac) return
              const b = await comp.mix(u, Math.min(1, end - u))
              if (playing && sound === ac) schedule(b, t0 + u - at)
            }
          })().catch(say)
        } else start = performance.now()
      } catch (e) {
        stopSound()
        playing = false
        throw e
      }
    }
    const tick = async () => {
      if (!playing || cleanup || !sheet.open || !view.isConnected) {
        playing = false
        return
      }
      const t = at + (performance.now() - start) / 1000
      if (t >= lengthOf(p)) {
        playing = false
        stopSound()
        return
      }
      await move(t)
      requestAnimationFrame(tick)
    }
    await tick()
  }
  const update = () => {
    save()
    draw()
  }
  const selected = () => p.clips.find((c) => c.id === active)
  const snapped = (v: number) => (snap ? Math.round(v * p.fps) / p.fps : v)
  async function add(item: Item) {
    const c = await asClip(item)
    c.start = magnetic ? lengthOf(p) : snapped(time)
    p.clips.push(c)
    active = c.id
    time = c.start
    update()
  }
  function draw() {
    playing = false
    stopSound()
    const b = panel('Video editor')
    b.append(view, stamp, playhead, inspector, saveStatus)
    playhead.style.width = '100%'
    playhead.max = String(lengthOf(p))
    playhead.step = String(1 / p.fps)
    playhead.oninput = () => void move(+playhead.value)
    const bar = el('div')
    bar.className = 'chips'
    b.append(bar)
    bar.append(
      button('◀ Frame', () => move(time - 1 / p.fps)),
      button('Play / pause preview', play),
      button('Frame ▶', () => move(time + 1 / p.fps)),
      button('Undo', () => {
        const old = history.pop()
        if (old) {
          future.push(structuredClone(p))
          Object.assign(p, old)
          checkpoint = structuredClone(p)
          save()
          draw()
        }
      }),
      button('Redo', () => {
        const n = future.pop()
        if (n) {
          history.push(structuredClone(p))
          Object.assign(p, n)
          checkpoint = structuredClone(p)
          save()
          draw()
        }
      }),
    )
    select(
      b,
      'Workspace',
      [
        'Timeline',
        'Transform',
        'Speed',
        'Keyframes',
        'Audio',
        'Effects',
        'Assistant',
        'Project & export',
      ],
      category,
      (v) => {
        category = v
        draw()
      },
    )
    const c = selected(),
      total = Math.max(1, lengthOf(p)),
      tracks = el('div')
    tracks.className = 'timeline-scroll'
    b.append(tracks)
    const inner = el('div')
    inner.style.width = zoom * 100 + '%'
    tracks.append(inner)
    for (const n of [...new Set(p.clips.map((c) => c.track))].sort(
      (a, b) => b - a,
    )) {
      const row = el('div')
      row.className = 'timeline-track'
      row.setAttribute('aria-label', 'Track ' + n)
      for (const c of p.clips.filter((c) => c.track === n)) {
        const chip = button(c.name, () => {
          active = c.id
          time = c.start
          draw()
        })
        chip.style.left = (100 * c.start) / total + '%'
        chip.style.width = Math.max(2, (100 * c.length) / total) + '%'
        chip.className = c.id === active ? 'selected' : ''
        row.append(chip)
      }
      inner.append(row)
    }
    if (category === 'Timeline') {
      select(
        b,
        'Add gallery source',
        ['', ...Array.from(assets!.keys(), String)],
        '',
        (id) => (id ? add(assets!.get(+id)!) : undefined),
        ['Choose media', ...Array.from(assets!.values(), (a) => a.name)],
      )
      file(
        b,
        'Import video, image or audio',
        'video/*,audio/*,image/*',
        async (f) => {
          const it: Item = { blob: f, date: Date.now(), name: f.name }
          it.id = Number(await put(it))
          assets!.set(it.id, it)
          await add(it)
        },
      )
      for (const kind of ['Text', 'Color', 'Adjustment'] as const)
        b.append(
          button('Add ' + kind, () => {
            const layer = clip(kind, kind)
            layer.start = time
            layer.track = Math.max(0, ...p.clips.map((c) => c.track)) + 1
            p.clips.push(layer)
            active = layer.id
            update()
          }),
        )
      toggle(b, 'Snap to output frames', snap, (v) => (snap = v))
      toggle(b, 'Append at end', magnetic, (v) => (magnetic = v))
      range(b, 'Timeline zoom', zoom, 1, 10, 0.25, (v) => {
        zoom = v
        inner.style.width = v * 100 + '%'
      })
      if (c) {
        if (c.kind === 'Text')
          entry(b, 'Title text', c.text, (v) => {
            c.text = v
            update()
          })
        if (c.kind === 'Text' || c.kind === 'Color')
          entry(
            b,
            'Clip color',
            c.color,
            (v) => {
              c.color = v
              update()
            },
            'color',
          )
        entry(b, 'Clip name', c.name, (v) => {
          c.name = v
          update()
        })
        range(b, 'Track', c.track, 0, 16, 1, (v) => {
          c.track = v
          save()
        })
        entry(
          b,
          'Start time',
          String(c.start),
          (v) => {
            c.start = Math.max(0, snapped(+v || 0))
            update()
          },
          'number',
        )
        entry(
          b,
          'Timeline length',
          String(c.length),
          (v) => {
            c.length = clamp(+v || 1, 1 / p.fps, 86400)
            update()
          },
          'number',
        )
        entry(
          b,
          'Source in / slip',
          String(c.offset),
          (v) => {
            c.offset = clamp(+v || 0, 0, c.span)
            update()
          },
          'number',
        )
        const del = (ripple: boolean) => {
          p.clips = p.clips.filter((x) => x.id !== c.id)
          if (ripple)
            for (const x of p.clips)
              if (x.start >= c.start + c.length && x.track === c.track)
                x.start -= c.length
          active = p.clips[0]?.id || ''
          time = Math.min(time, lengthOf(p))
          update()
        }
        b.append(
          button('Split at playhead', () => {
            const right = split(c, snapped(time))
            p.clips.push(right)
            active = right.id
            update()
          }),
          button('Copy clip', () => (clipboard = structuredClone(c))),
          button('Duplicate', () => {
            const v = structuredClone(c)
            v.id = crypto.randomUUID()
            v.start = c.start + c.length
            p.clips.push(v)
            active = v.id
            update()
          }),
          button('Cut', () => {
            clipboard = structuredClone(c)
            del(false)
          }),
          button('Delete', () => del(false)),
          button('Ripple delete', () => del(true)),
        )
      }
      if (clipboard)
        b.append(
          button('Paste clip', () => {
            const n = structuredClone(clipboard!)
            n.id = crypto.randomUUID()
            n.start = time
            p.clips.push(n)
            active = n.id
            update()
          }),
        )
      b.append(
        button('Add project marker', () => {
          p.markers.push(time)
          update()
        }),
      )
      if (p.markers.length)
        select(b, 'Go to marker', p.markers.map(String), '', (v) => move(+v))
    }
    if (c && ['Transform', 'Speed', 'Audio', 'Effects'].includes(category)) {
      const keys: Property[] =
        category === 'Transform'
          ? ['x', 'y', 'scale', 'rotation', 'opacity']
          : category === 'Speed'
            ? ['speed']
            : category === 'Audio'
              ? ['volume']
              : ['exposure', 'saturation', 'blur']
      for (const k of keys) {
        const [lo, hi, step] = properties[k]
        range(b, k, c.value[k], lo, hi, step, (v) => {
          c.value[k] = v
          save()
          show()
        })
      }
      if (category === 'Transform') {
        select(b, 'Fit', ['contain', 'cover'], c.fit, (v) => {
          c.fit = v as Clip['fit']
          update()
        })
        toggle(b, 'Mirror', c.mirror, (v) => {
          c.mirror = v
          update()
        })
        if (['Color', 'Text'].includes(c.kind))
          entry(
            b,
            'Color',
            c.color,
            (v) => {
              c.color = v
              update()
            },
            'color',
          )
        if (c.kind === 'Text')
          entry(b, 'Title', c.text, (v) => {
            c.text = v
            update()
          })
      }
      if (category === 'Speed') {
        select(
          b,
          'Slow motion factor',
          ['1', '2', '4', '8', '10', '16', '20', '32', '40'],
          String(1 / c.value.speed),
          (v) => {
            c.value.speed = 1 / +v
            c.length = (c.span - c.offset) * +v
            update()
          },
        )
        toggle(b, 'Reverse clip', c.reverse, (v) => {
          c.reverse = v
          c.offset = v ? c.span - 0.000001 : 0
          update()
        })
        toggle(b, 'Freeze source frame', c.freeze, (v) => {
          if (v) c.offset = sourceTime(c, Math.max(0, time - c.start))
          c.freeze = v
          update()
        })
      }
      if (category === 'Audio') {
        toggle(b, 'Mute clip', c.muted, (v) => {
          c.muted = v
          save()
        })
        for (const [k, label, min, max, step] of [
          ['pan', 'Stereo pan', -1, 1, 0.01],
          ['highpass', 'High-pass Hz', 0, 1000, 10],
          ['lowpass', 'Low-pass Hz', 500, 22000, 50],
          ['gate', 'Noise gate threshold', 0, 0.15, 0.001],
          ['fade', 'Audio / visual fade seconds', 0, 5, 0.05],
        ] as const)
          range(b, label, c[k], min, max, step, (v) => {
            c[k] = v
            save()
          })
        toggle(b, 'Voice compression', c.compress, (v) => {
          c.compress = v
          save()
        })
        b.append(
          button('Analyze waveform', async () => {
            const tmp = new Composition({ ...p, clips: [c] }, assets!, 160)
            try {
              await tmp.prepareAudio(prefs.renderBudget * 1048576)
              const a = tmp.audio.get(c.asset)
              if (!a) throw Error('No audio track')
              const wave = surface(480, 72),
                ctx = wave.getContext('2d')!,
                samples = a.getChannelData(0)
              ctx.fillStyle = '#76e5ef'
              for (let x = 0; x < 480; x++) {
                let peak = 0
                const step = Math.max(1, Math.floor(samples.length / 480 / 100))
                for (
                  let i = Math.floor((x * samples.length) / 480);
                  i < ((x + 1) * samples.length) / 480;
                  i += step
                )
                  peak = Math.max(peak, Math.abs(samples[i] || 0))
                ctx.fillRect(x, 36 - peak * 35, 1, peak * 70)
              }
              wave.className = 'viewer'
              b.append(wave)
            } finally {
              await tmp.close()
            }
          }),
        )
      }
      if (category === 'Effects') {
        if (c.kind === 'Video') {
          let strength = 0.7,
            margin = 0.08
          range(
            b,
            'Stabilization strength',
            strength,
            0,
            1,
            0.05,
            (v) => (strength = v),
          )
          range(
            b,
            'Stabilization crop margin per edge',
            margin,
            0.01,
            0.25,
            0.01,
            (v) => (margin = v),
          )
          b.append(
            button('Analyze stabilization keyframes', async () => {
              const { stabilize } = await import('./suggest')
              const proposal = await stabilize(
                assets!.get(c.asset)!,
                c,
                strength,
                margin,
              )
              b.append(
                button('Apply stabilized transform', () => {
                  Object.assign(c, proposal)
                  update()
                }),
              )
            }),
          )
        }
        select(
          b,
          'Effect',
          ['None', 'Vignette', 'Film grain', 'Light leak', 'Letterbox'],
          c.effect,
          (v) => {
            c.effect = v
            update()
          },
        )
        range(b, 'Effect strength', c.intensity, 0, 1, 0.01, (v) => {
          c.intensity = v
          save()
          show()
        })
        select(
          b,
          'Transition',
          ['Dissolve', 'Zoom', 'Wipe'],
          c.transition,
          (v) => {
            c.transition = v
            update()
          },
        )
        range(b, 'Transition duration', c.fade, 0, 5, 0.05, (v) => {
          c.fade = v
          save()
          show()
        })
      }
    }
    if (c && category === 'Keyframes') {
      select(b, 'Animate', Object.keys(properties), prop, (v) => {
        prop = v as Property
        draw()
      })
      select(
        b,
        'Easing',
        ['Linear', 'Hold', 'Ease in', 'Ease out', 'Ease in out', 'Bezier'],
        ease,
        (v) => {
          ease = v as Ease
          draw()
        },
      )
      if (ease === 'Bezier') {
        range(b, 'First control value', c1, 0, 1, 0.01, (v) => (c1 = v))
        range(b, 'Second control value', c2, 0, 1, 0.01, (v) => (c2 = v))
      }
      let val = evaluate(c, prop, Math.max(0, time - c.start))
      range(b, 'Key value', val, ...properties[prop], (v) => (val = v))
      b.append(
        button('Set key at playhead', () => {
          addKey(c, prop, clamp(time - c.start, 0, c.length), val, ease, c1, c2)
          update()
        }),
      )
      const graph = surface(400, 72),
        cx = graph.getContext('2d')!
      cx.strokeStyle = '#76e5ef'
      cx.beginPath()
      for (let x = 0; x < 400; x++) {
        const [min, max] = properties[prop],
          y =
            72 -
            (72 * (evaluate(c, prop, (x / 399) * c.length) - min)) / (max - min)
        if (x) cx.lineTo(x, y)
        else cx.moveTo(x, y)
      }
      cx.stroke()
      graph.className = 'viewer'
      b.append(graph)
      for (const k of c.keys[prop] || [])
        b.append(
          button('Remove ' + k.t.toFixed(3) + ' s key', () => {
            c.keys[prop] = c.keys[prop]!.filter((x) => x !== k)
            update()
          }),
        )
    }
    if (category === 'Assistant') {
      entry(b, 'Editing instruction', command, (v) => (command = v))
      b.append(
        button('Preview operation', () => {
          const action = interpret(command)
          b.append(
            el('pre', JSON.stringify(action, null, 2)),
            button('Apply operation', () => {
              if (action.kind === 'fps') {
                p.motionFPS = action.n
                p.fps = action.n
                p.interpolation = true
              } else if (action.kind === 'height') {
                p.width = Math.round((p.width * action.n) / p.height / 2) * 2
                p.height = action.n
              } else if (action.kind === 'slow' && c) {
                c.value.speed = 1 / action.n
                c.length = (c.span - c.offset) * action.n
              } else if (action.kind === 'grade' && c) {
                if (action.sharpness || action.highlights)
                  throw Error(
                    'This selective adjustment is available in the photo editor',
                  )
                c.value.exposure = action.exposure ?? -0.12
                c.value.saturation = action.profile === 'Deep Cinema' ? 0.82 : 1
              } else
                throw Error(
                  'Use this command in the appropriate camera or photo tool',
                )
              update()
            }),
          )
        }),
      )
      if (c?.kind === 'Video')
        b.append(
          button('Analyze highlights & tracking', async () => {
            const { suggestEdits } = await import('./suggest')
            const result = await suggestEdits(assets!.get(c.asset)!, c)
            b.append(
              el('p', result.note),
              button('Apply editable highlight and crop keys', () => {
                Object.assign(c, result.clip)
                update()
              }),
            )
          }),
        )
    }
    if (category === 'Project & export') {
      entry(b, 'Project name', p.name, (v) => {
        p.name = v || 'Untitled'
        save()
      })
      select(
        b,
        'Reframe',
        ['16:9', '9:16', '1:1', '4:5', '2.39:1'],
        '',
        (v) => {
          const [x, y] = v.split(':').map(Number)
          p.width = Math.max(16, Math.round((p.height * x) / y / 2) * 2)
          update()
        },
      )
      for (const [k, label, min, max] of [
        ['width', 'Output width', 16, 8192],
        ['height', 'Output height', 16, 8192],
        ['fps', 'Output / playback FPS', 1, 1000],
        ['motionFPS', 'Motion sampling FPS', 1, 2000],
        ['bitrate', 'Video Mbps', 1, 200],
      ] as const)
        entry(
          b,
          label,
          String(p[k]),
          (v) => {
            p[k] = Math.round(clamp(+v || min, min, max))
            update()
          },
          'number',
        )
      range(
        b,
        'Motion-aware temporal denoise',
        p.noise || 0,
        0,
        1,
        0.05,
        (v) => {
          p.noise = v
          save()
          show()
        },
      )
      range(b, 'Exposure stabilization', p.flicker || 0, 0, 1, 0.05, (v) => {
        p.flicker = v
        save()
        show()
      })
      range(
        b,
        'Neural 2× reconstruction mix (offline pack)',
        p.neural || 0,
        0,
        1,
        0.05,
        (v) => {
          p.neural = v
          save()
        },
      )
      select(
        b,
        'Encoder target',
        ['Auto', 'avc', 'hevc', 'vp8', 'vp9', 'av1'],
        p.codec,
        (v) => {
          p.codec = v
          save()
        },
      )
      toggle(b, 'Motion-compensated interpolation', p.interpolation, (v) => {
        p.interpolation = v
        save()
      })
      toggle(b, 'Mix project audio', p.audio, (v) => {
        p.audio = v
        save()
      })
      b.append(
        button('Queue render', async () => {
          validateProject(p)
          if (!p.clips.length) throw Error('Add a source first')
          await enqueue(p)
          await pending
          close()
          await queuePanel()
        }),
        button('Save version', async () => {
          await version(p)
          say('Project version saved')
        }),
        button('Back up project and source media', () => archive(p, assets!)),
        button('Project library', async () => {
          await pending
          close()
          await library(prefs)
        }),
      )
      void read<Project[]>('revisions', p.id + ':history').then((versions) => {
        if (versions?.length && b.isConnected)
          select(
            b,
            'Restore version',
            ['', ...versions.map((_, i) => String(i + 1))],
            '',
            (n) => {
              if (n) {
                Object.assign(p, versions[+n - 1])
                update()
              }
            },
          )
      })
    }
    show()
  }
  draw()
}
