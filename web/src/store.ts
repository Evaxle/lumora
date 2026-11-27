import { filename } from './core'
export interface Item {
  id?: number
  name: string
  date: number
  blob: Blob
  original?: Blob
  thumb?: Blob
  fav?: boolean
  deleted?: number
  album?: string
  meta?: Record<string, unknown>
  edit?: Record<string, unknown>
}
const db = new Promise<IDBDatabase>((ok, no) => {
  const r = indexedDB.open('lumora-media', 1)
  r.onupgradeneeded = () =>
    r.result.createObjectStore('media', { keyPath: 'id', autoIncrement: true })
  r.onsuccess = () => ok(r.result)
  r.onerror = () => no(r.error)
})
export async function store<T>(
  mode: IDBTransactionMode,
  fn: (s: IDBObjectStore) => IDBRequest<T>,
) {
  const tx = (await db).transaction('media', mode),
    r = fn(tx.objectStore('media'))
  return new Promise<T>((ok, no) => {
    tx.oncomplete = () => ok(r.result)
    tx.onabort = tx.onerror = () =>
      no(tx.error || r.error || Error('Local storage transaction failed'))
  })
}
type Packed = { bytes: ArrayBuffer; type: string }
type Payload = Blob | Packed
const unpack = (v: Payload) =>
  v instanceof Blob ? v : new Blob([v.bytes], { type: v.type })
let binary = false
export async function put(i: Item) {
  if (!binary) {
    try {
      return await store('readwrite', (s) => s.put(i))
    } catch (e) {
      if ((e as Error).name === 'QuotaExceededError') throw e
    }
  }
  const entry: Record<string, unknown> = { ...i }
  for (const key of ['blob', 'thumb', 'original'] as const) {
    const blob = i[key]
    if (blob) entry[key] = { bytes: await blob.arrayBuffer(), type: blob.type }
  }
  const id = await store('readwrite', (s) => s.put(entry))
  binary = true
  return id
}
export const remove = (id: number) => store('readwrite', (s) => s.delete(id))
export async function* pages() {
  let key: IDBValidKey | undefined
  while (true) {
    const rows = (await store('readonly', (s) =>
      s.getAll(
        key === undefined ? undefined : IDBKeyRange.lowerBound(key, true),
        60,
      ),
    )) as Item[]
    if (!rows.length) return
    for (const row of rows) {
      row.blob = unpack(row.blob)
      if (row.thumb) row.thumb = unpack(row.thumb)
      if (row.original) row.original = unpack(row.original)
    }
    yield rows
    key = rows.at(-1)!.id
  }
}
export async function share(blobs: { blob: Blob; name?: string }[]) {
  const files = blobs.map(
    (x) =>
      new File([x.blob], x.name || filename(x.blob), { type: x.blob.type }),
  )
  if (navigator.canShare?.({ files })) return navigator.share({ files })
  for (const file of files) {
    const url = URL.createObjectURL(file),
      a = document.createElement('a')
    a.href = url
    a.download = file.name
    a.click()
    setTimeout(() => URL.revokeObjectURL(url), 30000)
  }
}
