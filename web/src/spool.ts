import { put } from './store'
import { filename } from './core'
async function directory() {
  return (await navigator.storage.getDirectory()).getDirectoryHandle(
    'lumora-recordings',
    { create: true },
  )
}
export class Spool {
  pending = Promise.resolve()
  fault = ''
  constructor(
    readonly dir: FileSystemDirectoryHandle,
    readonly handle: FileSystemFileHandle,
    readonly writer: FileSystemWritableFileStream,
  ) {}
  static async create(type: string) {
    try {
      const dir = await directory(),
        ext = type.includes('mp4') ? 'mp4' : 'webm',
        handle = await dir.getFileHandle(crypto.randomUUID() + '.' + ext, {
          create: true,
        })
      return new Spool(dir, handle, await handle.createWritable())
    } catch {
      return undefined
    }
  }
  append(blob: Blob) {
    this.pending = this.pending
      .then(async () => {
        if (!this.fault) await this.writer.write(blob)
      })
      .catch((e) => {
        this.fault = String(e)
      })
  }
  async finish(type: string) {
    await this.pending
    await this.writer.close()
    if (this.fault) throw Error(this.fault)
    const f = await this.handle.getFile()
    const parts: Blob[] = []
    for (let n = 0; n < f.size; n += 4 * 1024 * 1024)
      parts.push(
        new Blob([await f.slice(n, n + 4 * 1024 * 1024).arrayBuffer()]),
      )
    return new Blob(parts, { type })
  }
  async discard() {
    try {
      await this.dir.removeEntry(this.handle.name)
    } catch {}
  }
}
export async function recoverClips() {
  let count = 0
  const dir = await directory()
  const values = (
    dir as unknown as { values(): AsyncIterable<FileSystemFileHandle> }
  ).values()
  for await (const h of values) {
    if (h.kind !== 'file') continue
    const f = await h.getFile()
    if (f.size) {
      const blob = new Blob([await f.arrayBuffer()], {
        type: h.name.endsWith('.mp4') ? 'video/mp4' : 'video/webm',
      })
      await put({
        blob,
        date: f.lastModified,
        name: filename(blob, 'Recovered'),
        meta: { recovered: true },
      })
      count++
    }
    await dir.removeEntry(h.name)
  }
  return count
}
