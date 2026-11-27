export const el = <K extends keyof HTMLElementTagNameMap>(
  tag: K,
  text = '',
) => {
  const e = document.createElement(tag)
  if (text) e.textContent = text
  return e
}
export const $ = <T extends HTMLElement = HTMLElement>(id: string) =>
  document.getElementById(id) as T
export const sheet = $<HTMLDialogElement>('sheet'),
  body = $('sheetBody')
export function panel(title: string) {
  sheet.querySelector('h2')!.textContent = title
  body.replaceChildren()
  if (!sheet.open) sheet.showModal()
  sheet.scrollTop = 0
  return body
}
export function say(message: unknown) {
  const s = String(message instanceof Error ? message.message : message)
  const t = $('toast')
  t.textContent = s
  t.hidden = false
  clearTimeout(hide)
  hide = window.setTimeout(() => (t.hidden = true), 4300)
  if (sheet.open) {
    let p = body.querySelector<HTMLElement>('[role=status]')
    if (!p) {
      p = el('p')
      p.setAttribute('role', 'status')
      body.append(p)
    }
    p.textContent = s
  }
}
let hide = 0
export const safe = (fn: () => unknown) => () => {
  try {
    Promise.resolve(fn()).catch((e) => {
      if (e?.name !== 'AbortError') say(e)
    })
  } catch (e) {
    say(e)
  }
}
export function button(label: string, fn: () => unknown) {
  const b = el('button', label)
  b.onclick = safe(fn)
  return b
}
export function choices(
  box: HTMLElement,
  items: string[],
  current: string,
  fn: (v: string) => unknown,
) {
  const wrap = el('div')
  wrap.className = 'chips'
  for (const v of items) {
    const b = button(v, () => fn(v))
    if (v === current) b.className = 'selected'
    wrap.append(b)
  }
  box.append(wrap)
  return wrap
}
function row(box: HTMLElement, name: string) {
  const r = el('label')
  r.className = 'row'
  r.append(el('span', name))
  box.append(r)
  return r
}
export function range(
  box: HTMLElement,
  name: string,
  v: number,
  min: number,
  max: number,
  step: number,
  fn: (v: number) => unknown,
) {
  const r = row(box, name),
    i = el('input'),
    o = el('output', String(+v.toFixed(2)))
  i.setAttribute('aria-label', name)
  i.type = 'range'
  Object.assign(i, {
    min: String(min),
    max: String(max),
    step: String(step),
    value: String(v),
  })
  i.oninput = safe(() => {
    const n = Number(i.value)
    o.value = String(+n.toFixed(2))
    return fn(n)
  })
  r.append(i, o)
  return i
}
export function toggle(
  box: HTMLElement,
  name: string,
  v: boolean,
  fn: (v: boolean) => unknown,
) {
  const r = row(box, name),
    i = el('input')
  i.setAttribute('aria-label', name)
  i.type = 'checkbox'
  i.checked = v
  i.onchange = safe(() => fn(i.checked))
  r.append(i)
  return i
}
export function entry(
  box: HTMLElement,
  name: string,
  v: string,
  fn: (v: string) => unknown,
  type = 'text',
) {
  const r = row(box, name),
    i = el('input')
  i.setAttribute('aria-label', name)
  i.type = type
  i.value = v
  i.onchange = safe(() => fn(i.value))
  r.append(i)
  return i
}
export function select(
  box: HTMLElement,
  name: string,
  values: string[],
  v: string,
  fn: (v: string) => unknown,
  labels?: string[],
) {
  const r = row(box, name),
    s = el('select')
  s.setAttribute('aria-label', name)
  values.forEach((a, i) => s.add(new Option(labels?.[i] || a, a)))
  s.value = v
  s.onchange = safe(() => fn(s.value))
  r.append(s)
  return s
}
export function file(
  box: HTMLElement,
  label: string,
  accept: string,
  fn: (f: File) => unknown,
) {
  const i = el('input')
  i.type = 'file'
  i.accept = accept
  i.hidden = true
  i.onchange = safe(async () => {
    if (i.files?.[0]) await fn(i.files[0])
    i.value = ''
  })
  box.append(
    button(label, () => i.click()),
    i,
  )
}
export function download(text: string, name: string) {
  const a = el('a'),
    u = URL.createObjectURL(new Blob([text], { type: 'application/json' }))
  a.href = u
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(u), 3000)
}
export const icons: Record<string, string> = {
  flash: 'm13 2-8 12h6l-1 8 9-13h-7z',
  settings:
    'm9 3 1-1h4l1 2 3 1 2 1 1 4-2 2 1 3-1 3-3 1-2 2h-4l-2-2-3-1-1-3 1-3-2-2 1-4 2-1z M15.5 12a3.5 3.5 0 1 0-7 0 3.5 3.5 0 0 0 7 0',
  spark: 'm13 3-8 11h6l-1 7 9-12h-7z',
  grid: 'M8 3v18m8-18v18M3 8h18M3 16h18',
  target:
    'M8 3H5a2 2 0 0 0-2 2v3m13-5h3a2 2 0 0 1 2 2v3M3 16v3a2 2 0 0 0 2 2h3m8 0h3a2 2 0 0 0 2-2v-3M16 12a4 4 0 1 0-8 0 4 4 0 0 0 8 0',
  ratio: 'M8 4H4v4m12-4h4v4M4 16v4h4m8 0h4v-4M8 8h8v8H8z',
  flip: 'M3 11a9 9 0 0 1 15-6l2 2m0-5v5h-5M21 13a9 9 0 0 1-15 6l-2-2m0 5v-5h5',
  gallery: 'M4 4h16v16H4z M4 17l6-6 4 4 2-2 4 4 M16 8h.01',
}
export function iconize() {
  document.querySelectorAll<HTMLElement>('[data-icon]').forEach((e) => {
    e.innerHTML =
      '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="' +
      icons[e.dataset.icon!] +
      '"/></svg>'
  })
}
$('close').onclick = () => sheet.close()
sheet.onclick = (e) => {
  if (e.target === sheet && e.clientY < sheet.getBoundingClientRect().top)
    sheet.close()
}
let sy = 0,
  sx = 0,
  swipe = false
sheet.querySelector('header')!.ontouchstart = (e) => {
  swipe =
    e.touches.length === 1 &&
    sheet.scrollTop <= 1 &&
    !(e.target as Element).closest('button')
  sy = e.touches[0].clientY
  sx = e.touches[0].clientX
}
sheet.querySelector('header')!.ontouchend = (e) => {
  if (
    swipe &&
    e.changedTouches[0].clientY - sy > 70 &&
    Math.abs(e.changedTouches[0].clientX - sx) < 35
  )
    sheet.close()
}
