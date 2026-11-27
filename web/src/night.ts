import { delay, surface } from './core'
import { nightPlan } from './night-align'

export async function captureNight(
  video: HTMLVideoElement,
  seconds: number,
  requested: number,
  style: string,
  active: () => boolean,
  done: () => boolean,
  progress: (title: string, subtitle: string) => void,
) {
  const { count } = nightPlan(seconds, requested)
  const scale = Math.min(
    1,
    2560 / Math.max(video.videoWidth, video.videoHeight),
  )
  const canvas = surface(video.videoWidth * scale, video.videoHeight * scale)
  const ctx = canvas.getContext('2d')!
  const worker = new Worker(new URL('./night.worker.ts', import.meta.url), {
    type: 'module',
  })
  let failure: Error | undefined,
    pending = false,
    accepted = 0,
    sent = 0,
    kept = 0,
    lastFrame = -1
  let lock: WakeLockSentinel | undefined,
    finished = false
  void navigator.wakeLock
    ?.request('screen')
    .then((value) => {
      if (finished) void value.release().catch(() => {})
      else lock = value
    })
    .catch(() => {})
  worker.onerror = () => {
    failure = Error('Night processing stopped')
    pending = false
  }
  worker.onmessage = ({ data }) => {
    pending = false
    if (data.kind === 'error') failure = Error(data.error)
    else {
      accepted = data.accept
      kept = data.total
      if (data.image) {
        ctx.drawImage(data.image, 0, 0)
        data.image.close()
      }
    }
  }
  worker.postMessage({
    kind: 'init',
    w: canvas.width,
    h: canvas.height,
    seconds,
    style,
  })
  const start = performance.now(),
    end = start + seconds * 1000,
    interval = (seconds * 1000) / (count - 1)
  try {
    while (true) {
      if (!active()) throw Error('Night capture interrupted')
      if (failure) throw failure
      const now = performance.now()
      const remaining = Math.max(0, Math.ceil((end - now) / 1000))
      progress(
        'Night · ' +
          Math.floor(remaining / 60) +
          ':' +
          String(remaining % 60).padStart(2, '0'),
        kept >= 4 && accepted / kept < 0.6
          ? 'Hold camera steady · ' + accepted + ' frames kept'
          : accepted + ' frames kept · tap shutter to finish',
      )
      if (
        !pending &&
        (!done() || !accepted) &&
        now >= start + sent * interval &&
        sent < count &&
        lastFrame !== video.currentTime
      ) {
        lastFrame = video.currentTime
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height)
        const image = await createImageBitmap(canvas)
        if (!active()) {
          image.close()
          throw Error('Night capture interrupted')
        }
        pending = true
        worker.postMessage({ kind: 'frame', image }, [image])
        sent++
      }
      if (
        !pending &&
        ((done() && accepted > 0) ||
          (now >= end && (sent >= count || now >= end + 500)))
      )
        break
      await delay(125)
    }
    pending = true
    worker.postMessage({ kind: 'finish' })
    progress('Finishing Night photo', accepted + ' aligned frames')
    while (pending && !failure) {
      if (!active()) throw Error('Night capture interrupted')
      await delay(80)
    }
    if (failure) throw failure
    return {
      canvas,
      accepted,
      attempted: kept,
      seconds,
      elapsedSeconds: (performance.now() - start) / 1000,
    }
  } finally {
    finished = true
    void lock?.release().catch(() => {})
    worker.terminate()
  }
}
