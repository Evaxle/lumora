import { migrateAsset } from './vault'
import { pages, latestMedia, put, remove, share, type Item } from './store'
import {
  el,
  $,
  button,
  select,
  entry,
  panel,
  body,
  sheet,
  say,
  safe,
} from './ui'
import { blobOf, filename, surface, type Prefs } from './core'
import { thumbnail } from './render'
const edited: typeof import('./editor').edited = async (...args) =>
  (await import('./editor')).edited(...args)
let urls: string[] = [],
  detailUrls: string[] = [],
  generation = 0,
  latestUrl = '',
  rows: Item[] = [],
  current: Item[] = [],
  selected = new Set<number>(),
  filter = 'All',
  sort = 'Newest',
  search = '',
  limit = 60,
  album = '',
  multiple = false
const url = (b: Blob, arr: string[]) => {
  const u = URL.createObjectURL(b)
  arr.push(u)
  return u
}
export function release() {
  generation++
  urls.forEach(URL.revokeObjectURL)
  urls = []
  rows = []
  current = []
  selected.clear()
}
export async function latest() {
  const item = await latestMedia()
  const b = $('latest')
  if (latestUrl) URL.revokeObjectURL(latestUrl)
  if (!item) {
    b.textContent = 'Gallery'
    return
  }
  if (item.thumb || item.blob.type.startsWith('image/')) {
    const img = el('img')
    img.alt = 'Latest capture'
    img.src = latestUrl = URL.createObjectURL(item.thumb || item.blob)
    b.replaceChildren(img)
  } else b.textContent = '▶'
}
function preview(item: Item, arr: string[], full = false) {
  if ((item.thumb && !full) || item.blob.type.startsWith('image/')) {
    const i = el('img')
    i.loading = 'lazy'
    i.alt = item.name
    i.src = url(!full && item.thumb ? item.thumb : item.blob, arr)
    return i
  }
  const v = el('video')
  v.src = url(item.blob, arr)
  v.playsInline = true
  v.controls = full
  v.preload = 'metadata'
  return v
}
export async function gallery(p: Prefs) {
  const gen = ++generation
  rows = []
  for await (const part of pages()) {
    if (gen !== generation) return
    rows.push(...part)
  }
  if (gen !== generation) return
  draw(p)
}
function draw(p: Prefs) {
  urls.forEach(URL.revokeObjectURL)
  urls = []
  const box = $('library')
  box.replaceChildren()
  const tools = el('div')
  box.append(tools)
  entry(tools, 'Search', search, (v) => {
    search = v
    limit = 60
    draw(p)
  })
  select(
    tools,
    'Show',
    ['All', 'Favorites', 'Photos', 'Videos', 'Recently deleted'],
    filter,
    (v) => {
      filter = v
      limit = 60
      selected.clear()
      draw(p)
    },
  )
  select(tools, 'Order', ['Newest', 'Oldest', 'Name'], sort, (v) => {
    sort = v
    draw(p)
  })
  const albums = [
    ...new Set(rows.map((r) => r.album).filter(Boolean)),
  ] as string[]
  select(
    tools,
    'Album',
    ['', ...albums],
    album,
    (v) => {
      album = v
      draw(p)
    },
    ['All albums', ...albums],
  )
  const bar = el('div')
  bar.className = 'chips'
  box.append(bar)
  bar.append(
    button(multiple ? 'Done' : 'Select', () => {
      multiple = !multiple
      selected.clear()
      draw(p)
    }),
  )
  const batch = () => current.filter((x) => selected.has(x.id!))
  if (multiple && selected.size) {
    bar.append(
      button('Export ' + selected.size, async () =>
        share(
          await Promise.all(
            batch().map(async (x) =>
              x.edit
                ? {
                    blob: await edited(
                      x,
                      p.losslessPhoto ? 'image/png' : p.format,
                      p.quality,
                    ),
                  }
                : x,
            ),
          ),
        ),
      ),
    )
    if (filter === 'Recently deleted')
      bar.append(
        button('Restore', async () => {
          for (const x of batch()) {
            delete x.deleted
            await put(x)
          }
          selected.clear()
          await latest()
          await gallery(p)
        }),
      )
    else
      bar.append(
        button('Move to trash', async () => {
          if (!confirm('Move selected items to Recently deleted?')) return
          for (const x of batch()) {
            x.deleted = Date.now()
            await put(x)
          }
          selected.clear()
          await latest()
          await gallery(p)
        }),
        button('Apply copied adjustments', async () => {
          const value = await migrateAsset('lumora.edit')
          if (!value) throw Error('Copy adjustments in the editor first')
          for (const x of batch().filter((r) =>
            r.blob.type.startsWith('image/'),
          )) {
            x.edit = JSON.parse(value)
            await put(x)
          }
          say('Saved adjustments')
        }),
      )
  }
  current = rows
    .filter(
      (x) =>
        Boolean(x.deleted) === (filter === 'Recently deleted') &&
        (!album || album === x.album) &&
        (filter !== 'Favorites' || x.fav) &&
        (filter !== 'Photos' || x.blob.type.startsWith('image/')) &&
        (filter !== 'Videos' || x.blob.type.startsWith('video/')) &&
        [x.name, x.album, JSON.stringify(x.meta)]
          .join(' ')
          .toLowerCase()
          .includes(search.toLowerCase()),
    )
    .sort((a, b) =>
      sort === 'Name'
        ? a.name.localeCompare(b.name)
        : sort === 'Newest'
          ? b.date - a.date
          : a.date - b.date,
    )
  let day = '',
    grid = el('div')
  for (const item of current.slice(0, limit)) {
    const date = new Date(item.date).toLocaleDateString()
    if (date !== day) {
      day = date
      box.append(el('h3', date))
      grid = el('div')
      grid.className = 'photos'
      box.append(grid)
    }
    const b = button('', () => {
      if (!multiple) return detail(item, p)
      if (selected.has(item.id!)) selected.delete(item.id!)
      else selected.add(item.id!)
      draw(p)
    })
    b.setAttribute('aria-label', item.name)
    if (selected.has(item.id!)) b.classList.add('picked')
    b.append(preview(item, urls))
    if (item.blob.type.startsWith('video/')) b.append(el('time', '▶'))
    grid.append(b)
  }
  if (!current.length) box.append(el('p', 'No media in this view.'))
  if (current.length > limit)
    box.append(
      button('Load more', () => {
        limit += 60
        draw(p)
      }),
    )
}
async function detail(item: Item, p: Prefs) {
  detailUrls.forEach(URL.revokeObjectURL)
  detailUrls = []
  const b = panel(item.name),
    media = preview(item, detailUrls, true)
  media.className = 'viewer'
  const viewport = el('div')
  viewport.className = 'media-window'
  viewport.append(media)
  b.append(viewport)
  if (media instanceof HTMLVideoElement && item.meta?.playbackRate)
    media.playbackRate = Number(item.meta.playbackRate)
  if (item.edit && media instanceof HTMLImageElement) {
    const blob = await edited(item, 'image/jpeg', 0.9, { size: 900 })
    if (!media.isConnected) return
    media.src = url(blob, detailUrls)
  }
  const bar = el('div')
  bar.className = 'chips'
  b.append(bar)
  const go = (n: number) => {
    const next = current[current.indexOf(item) + n]
    if (next) return detail(next, p)
  }
  bar.append(
    button('Previous', () => go(-1)),
    button('Next', () => go(1)),
  )
  let start = 0,
    lastX = 0,
    lastY = 0,
    panX = 0,
    panY = 0,
    scale = 1,
    initial = 1,
    distance = 0,
    pinch = false
  function transform() {
    panX = Math.max(
      (-media.clientWidth * (scale - 1)) / 2,
      Math.min((media.clientWidth * (scale - 1)) / 2, panX),
    )
    panY = Math.max(
      (-media.clientHeight * (scale - 1)) / 2,
      Math.min((media.clientHeight * (scale - 1)) / 2, panY),
    )
    media.style.transform =
      'translate(' + panX + 'px,' + panY + 'px) scale(' + scale + ')'
  }
  viewport.ontouchstart = (e) => {
    const t = e.touches
    lastX = start = t[0].clientX
    lastY = t[0].clientY
    if (t.length === 2) {
      distance = Math.hypot(t[1].clientX - lastX, t[1].clientY - lastY)
      initial = scale
      pinch = true
    }
  }
  viewport.addEventListener(
    'touchmove',
    (e) => {
      const t = e.touches
      if (t.length === 2 && distance) {
        e.preventDefault()
        scale = Math.max(
          1,
          Math.min(
            8,
            (initial *
              Math.hypot(
                t[1].clientX - t[0].clientX,
                t[1].clientY - t[0].clientY,
              )) /
              distance,
          ),
        )
        transform()
      } else if (scale > 1 && t.length === 1) {
        e.preventDefault()
        panX += t[0].clientX - lastX
        panY += t[0].clientY - lastY
        lastX = t[0].clientX
        lastY = t[0].clientY
        transform()
      }
    },
    { passive: false },
  )
  viewport.ontouchend = (e) => {
    if (!e.touches.length) {
      const dx = e.changedTouches[0].clientX - start
      if (!pinch && scale === 1 && Math.abs(dx) > 85)
        safe(() => go(dx < 0 ? 1 : -1))()
      pinch = false
      distance = 0
    }
  }
  media.ondblclick = () => {
    scale = scale > 1 ? 1 : 2
    panX = panY = 0
    transform()
  }
  if (!item.deleted && item.blob.type.startsWith('image/'))
    bar.append(
      button('Enhance resolution', async () => {
        const { enhancePanel } = await import('./enhance')
        await enhancePanel(item, p)
      }),
    )
  if (!item.deleted)
    bar.append(
      button('Open timeline', async () => {
        const { projectFrom } = await import('./project-ui')
        await projectFrom(item, p)
      }),
    )
  if (item.deleted) {
    bar.append(
      button('Restore', async () => {
        delete item.deleted
        await put(item)
        sheet.close()
        await latest()
        await gallery(p)
      }),
      button('Delete permanently', async () => {
        if (!confirm('Permanently delete this file?')) return
        await remove(item.id!)
        sheet.close()
        await latest()
        await gallery(p)
      }),
    )
    return
  }
  bar.append(
    button(item.fav ? 'Unfavorite' : 'Favorite', async () => {
      item.fav = !item.fav
      await put(item)
      await detail(item, p)
      draw(p)
    }),
    button('Export', async () => {
      const blob = item.edit
        ? await edited(
            item,
            p.losslessPhoto ? 'image/png' : p.format,
            p.quality,
          )
        : item.blob
      await share([
        { blob, name: item.edit ? filename(blob, 'Lumora-edit') : item.name },
      ])
    }),
    button('Move to trash', async () => {
      item.deleted = Date.now()
      await put(item)
      sheet.close()
      await latest()
      await gallery(p)
    }),
  )
  if (item.blob.type.startsWith('image/'))
    bar.append(
      button('Edit', async () =>
        (await import('./editor')).editor(item, () => gallery(p)),
      ),
      button('Export with settings', async () => {
        const blob = await edited(
          item,
          p.losslessPhoto ? 'image/png' : p.format,
          p.quality,
        )
        await share([
          { blob, name: filename(blob, item.name.replace(/\.[^.]+$/, '')) },
        ])
      }),
    )
  if (item.original || item.edit)
    bar.append(
      button('Export original', () =>
        share([{ blob: item.original || item.blob }]),
      ),
    )
  entry(b, 'Filename', item.name, async (v) => {
    if (v.trim()) item.name = v.trim()
    await put(item)
  })
  entry(b, 'Album / session', item.album || '', async (v) => {
    item.album = v
    await put(item)
    draw(p)
  })
  b.append(
    el(
      'pre',
      JSON.stringify(
        {
          ...item.meta,
          date: new Date(item.date).toLocaleString(),
          bytes: item.blob.size,
          type: item.blob.type,
        },
        null,
        2,
      ),
    ),
  )
}
sheet.addEventListener('close', () => {
  detailUrls.forEach(URL.revokeObjectURL)
  detailUrls = []
})
export async function importMedia(files: FileList, p: Prefs) {
  for (const f of files) {
    if (!/^(image|video|audio)\//.test(f.type)) continue
    const item: Item = {
      blob: f,
      name: f.name,
      date: f.lastModified || Date.now(),
      album: p.session,
    }
    if (f.type.startsWith('image/')) {
      const img = new Image(),
        u = URL.createObjectURL(f)
      try {
        img.src = u
        await img.decode()
        const c = surface(200, (200 * img.naturalHeight) / img.naturalWidth)
        c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height)
        item.thumb = await blobOf(c)
        item.meta = { width: img.naturalWidth, height: img.naturalHeight }
      } finally {
        URL.revokeObjectURL(u)
      }
    }
    await put(item)
  }
  await latest()
  await gallery(p)
}
