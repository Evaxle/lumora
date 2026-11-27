const connection = new Promise<IDBDatabase>((resolve, reject) => {
  const r = indexedDB.open('lumora-workbench', 1)
  r.onupgradeneeded = () => {
    for (const name of ['projects', 'assets', 'jobs', 'revisions'])
      r.result.createObjectStore(name)
  }
  r.onsuccess = () => resolve(r.result)
  r.onerror = () => reject(r.error)
})
type Table = 'projects' | 'assets' | 'jobs' | 'revisions'
async function operation<T>(
  table: Table,
  mode: IDBTransactionMode,
  fn: (s: IDBObjectStore) => IDBRequest<T>,
) {
  const db = await connection,
    tx = db.transaction(table, mode),
    req = fn(tx.objectStore(table))
  return new Promise<T>((resolve, reject) => {
    tx.oncomplete = () => resolve(req.result)
    tx.onabort = tx.onerror = () =>
      reject(tx.error || req.error || Error('Local transaction failed'))
  })
}
export const read = <T>(table: Table, id: string) =>
  operation<T | undefined>(table, 'readonly', (s) => s.get(id))
export const write = (table: Table, id: string, value: unknown) =>
  operation(table, 'readwrite', (s) => s.put(value, id))
export const all = <T>(table: Table) =>
  operation<T[]>(table, 'readonly', (s) => s.getAll())
export const erase = (table: Table, id: string) =>
  operation(table, 'readwrite', (s) => s.delete(id))
export async function migrateAsset(name: string) {
  const saved = await read<string>('assets', name)
  if (saved !== undefined) return saved
  const legacy = localStorage.getItem(name)
  if (legacy) {
    await write('assets', name, legacy)
    localStorage.removeItem(name)
  }
  return legacy
}
