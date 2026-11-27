import { all, read, write, erase } from './vault'
import { mediaList, type Project } from './project'
import { delay, load } from './core'
import { el, button, panel, say, sheet } from './ui'
export interface Job {
  id: string
  photo?: import('./enhance').PhotoTask
  project: Project
  state:
    | 'Queued'
    | 'Rendering'
    | 'Paused'
    | 'Interrupted'
    | 'Failed'
    | 'Complete'
    | 'Cancelled'
  done: number
  total: number
  speed: number
  error: string
  rank: number
  output?: IDBValidKey
}
let running = '',
  pause = false,
  cancel = false,
  timer = 0
export async function enqueue(p: Project, photo?: Job['photo']) {
  const j: Job = {
    id: crypto.randomUUID(),
    photo,
    project: structuredClone(p),
    state: 'Queued',
    done: 0,
    total: 0,
    speed: 0,
    error: '',
    rank: Date.now(),
  }
  await write('jobs', j.id, j)
  return j
}
async function perform() {
  if (running) return
  const jobs = (await all<Job>('jobs')).sort((a, b) => a.rank - b.rank)
  const j = jobs.find((x) => x.state === 'Queued')
  if (!j) return
  running = j.id
  pause = cancel = false
  j.state = 'Rendering'
  j.done = 0
  j.error = ''
  await write('jobs', j.id, j)
  const started = performance.now()
  let last = 0
  try {
    const assets = await mediaList()
    const existing = [...assets.values()].find((x) => x.meta?.jobId === j.id)
    if (existing) j.output = existing.id
    else {
      const progress = async (done: number, total: number) => {
        if (cancel) throw Error('Cancelled')
        if (document.hidden) throw Error('Interrupted')
        while (
          (pause || !document.getElementById('camera')?.hidden) &&
          !cancel &&
          !document.hidden
        )
          await delay(150)
        if (cancel || document.hidden)
          throw Error(cancel ? 'Cancelled' : 'Interrupted')
        j.done = done
        j.total = total
        j.speed = (done * 1000) / (performance.now() - started)
        if (performance.now() - last > 500) {
          j.state = 'Rendering'
          await write('jobs', j.id, j)
          last = performance.now()
        }
      }
      if (j.photo) {
        const { enhance } = await import('./enhance')
        const asset = assets.get(j.photo.asset)
        if (!asset) throw Error('Original image missing')
        j.output = await enhance(
          j.photo,
          asset,
          load().renderBudget,
          progress,
          j.id,
        )
      } else {
        const { renderMovie } = await import('./timeline-render')
        j.output = await renderMovie(
          j.project,
          assets,
          load().renderBudget,
          progress,
          j.id,
        )
      }
    }
    j.done = j.total
    j.state = 'Complete'
    say('Render saved to Gallery')
  } catch (e) {
    j.error = (e as Error).message
    j.state = cancel
      ? 'Cancelled'
      : document.hidden || j.error === 'Interrupted'
        ? 'Interrupted'
        : 'Failed'
  } finally {
    try {
      await write('jobs', j.id, j)
    } finally {
      running = ''
    }
  }
  if (
    !document.hidden &&
    jobs.some((x) => x.id !== j.id && x.state === 'Queued')
  )
    setTimeout(() => void run(), 25)
}
export async function run() {
  if (navigator.locks)
    await navigator.locks.request(
      'lumora.render',
      { ifAvailable: true },
      async (lock) => {
        if (lock) await perform()
      },
    )
  else await perform()
}
export async function queuePanel() {
  const b = panel('Render queue')
  clearTimeout(timer)
  const list = el('div')
  b.append(list, button('Process queue', run))
  async function update() {
    if (!list.isConnected || !sheet.open) return
    const jobs = (await all<Job>('jobs')).sort((a, b) => a.rank - b.rank)
    list.replaceChildren()
    for (const j of jobs) {
      const active = running === j.id,
        orphan = !active && ['Rendering', 'Paused'].includes(j.state)
      const box = el('section')
      box.append(
        el('h3', j.project.name),
        el(
          'p',
          (orphan ? 'Interrupted' : active && pause ? 'Paused' : j.state) +
            ' · ' +
            j.project.width +
            ' × ' +
            j.project.height +
            (j.photo
              ? ' · neural photo'
              : ' · ' + j.project.fps + ' export fps'),
        ),
        el(
          'p',
          j.done +
            ' / ' +
            j.total +
            (j.photo ? ' tiles · ' : ' frames · ') +
            (j.total ? Math.round((100 * j.done) / j.total) : 0) +
            '% · ' +
            j.speed.toFixed(1) +
            (j.photo ? ' tiles/s' : ' frames/s') +
            (j.speed
              ? ' · ' + Math.ceil((j.total - j.done) / j.speed) + ' s remaining'
              : '') +
            ' ' +
            j.error,
        ),
      )
      if (active)
        box.append(
          button(pause ? 'Resume' : 'Pause', () => {
            pause = !pause
          }),
          button('Cancel', () => {
            cancel = true
          }),
        )
      else if (j.state !== 'Complete')
        box.append(
          button(
            orphan || j.state !== 'Queued'
              ? 'Restart from source'
              : 'Prioritize',
            async () => {
              j.state = 'Queued'
              j.rank = 0
              await write('jobs', j.id, j)
              void run()
            },
          ),
        )
      if (!active)
        box.append(
          button('Remove job', async () => {
            await erase('jobs', j.id)
            await update()
          }),
        )
      list.append(box)
    }
    if (!jobs.length) list.append(el('p', 'No queued renders.'))
    clearTimeout(timer)
    timer = window.setTimeout(update, 900)
  }
  await update()
}
