import {
  FilesetResolver,
  ObjectDetector,
  ImageSegmenter,
  ImageClassifier,
} from '@mediapipe/tasks-vision'
const wasm = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.32/wasm'
const root = 'https://storage.googleapis.com/mediapipe-models/'
let files: ReturnType<typeof FilesetResolver.forVisionTasks> | undefined
let detector: ObjectDetector | undefined,
  segmenter: ImageSegmenter | undefined,
  classifier: ImageClassifier | undefined
type Delegate = 'CPU' | 'GPU'
let preferred: Delegate | undefined
async function asset(path: string, report: (s: string) => void) {
  const res = await fetch(root + path)
  if (!res.ok) throw Error('Vision model download failed (' + res.status + ')')
  const total = Number(res.headers.get('Content-Length')),
    reader = res.body?.getReader()
  if (!reader) return new Uint8Array(await res.arrayBuffer())
  const parts: Uint8Array[] = []
  let bytes = 0
  while (true) {
    const next = await reader.read()
    if (next.done) break
    parts.push(next.value)
    bytes += next.value.length
    report(
      'Loading model · ' +
        (bytes / 1e6).toFixed(1) +
        (total ? ' / ' + (total / 1e6).toFixed(1) : '') +
        ' MB',
    )
  }
  const data = new Uint8Array(bytes)
  let i = 0
  for (const part of parts) {
    data.set(part, i)
    i += part.length
  }
  return data
}
async function selectRuntime<T extends { close(): void }>(
  create: (d: Delegate) => Promise<T>,
  run: (model: T, c: ImageBitmap) => void,
  report: (s: string) => void,
) {
  if (
    typeof OffscreenCanvas === 'undefined' ||
    typeof createImageBitmap === 'undefined'
  ) {
    preferred = 'CPU'
    return create('CPU')
  }
  if (preferred) {
    try {
      return await create(preferred)
    } catch {
      preferred = undefined
    }
  }
  const test = new OffscreenCanvas(96, 96),
    cx = test.getContext('2d')!
  cx.fillStyle = '#888'
  cx.fillRect(0, 0, 96, 96)
  const im = await createImageBitmap(test)
  let winner: T | undefined,
    best = Infinity
  try {
    for (const delegate of ['CPU', 'GPU'] as const) {
      let trial: T | undefined
      try {
        report('Benchmarking ' + delegate + ' inference')
        trial = await create(delegate)
        run(trial, im)
        const t = performance.now()
        run(trial, im)
        run(trial, im)
        const ms = performance.now() - t
        if (ms < best) {
          winner?.close()
          winner = trial
          trial = undefined
          best = ms
          preferred = delegate
        }
      } catch {
      } finally {
        trial?.close()
      }
    }
  } finally {
    im.close()
  }
  if (!winner) throw Error('No compatible local inference backend')
  return winner
}
export async function models(
  kind: 'objects' | 'portrait',
  report: (s: string) => void = () => {},
) {
  const env = await (files ??= FilesetResolver.forVisionTasks(wasm).catch(
    (e) => {
      files = undefined
      throw e
    },
  ))
  if (kind === 'objects' && !detector) {
    const bytes = await asset(
      'object_detector/efficientdet_lite0/int8/1/efficientdet_lite0.tflite',
      report,
    )
    detector = await selectRuntime(
      (delegate) =>
        ObjectDetector.createFromOptions(env, {
          baseOptions: { modelAssetBuffer: bytes, delegate },
          runningMode: 'IMAGE',
          scoreThreshold: 0.42,
          maxResults: 8,
        }),
      (m, c) => m.detect(c),
      report,
    )
  }
  if (kind === 'objects' && !classifier) {
    const bytes = await asset(
      'image_classifier/efficientnet_lite0/int8/1/efficientnet_lite0.tflite',
      report,
    )
    classifier = await selectRuntime(
      (delegate) =>
        ImageClassifier.createFromOptions(env, {
          baseOptions: { modelAssetBuffer: bytes, delegate },
          runningMode: 'IMAGE',
          maxResults: 2,
          scoreThreshold: 0.32,
        }),
      (m, c) => m.classify(c),
      report,
    )
  }
  if (kind === 'portrait' && !segmenter) {
    const bytes = await asset(
      'image_segmenter/selfie_segmenter/float16/1/selfie_segmenter.tflite',
      report,
    )
    segmenter = await selectRuntime(
      (delegate) =>
        ImageSegmenter.createFromOptions(env, {
          baseOptions: { modelAssetBuffer: bytes, delegate },
          runningMode: 'IMAGE',
          outputCategoryMask: false,
          outputConfidenceMasks: true,
        }),
      (m, c) => m.segment(c).close(),
      report,
    )
  }
  return preferred || 'CPU'
}
export function dispose() {
  detector?.close()
  segmenter?.close()
  classifier?.close()
  detector = undefined
  segmenter = undefined
  classifier = undefined
}
export function detect(c: HTMLCanvasElement | ImageBitmap) {
  return (
    detector?.detect(c).detections.flatMap((d) => {
      const b = d.boundingBox
      if (!b) return []
      return [
        {
          x: (b.originX + b.width / 2) / c.width,
          y: (b.originY + b.height / 2) / c.height,
          width: b.width / c.width,
          height: b.height / c.height,
          area: (b.width * b.height) / (c.width * c.height),
          confidence: d.categories[0].score,
          label: d.categories[0].categoryName,
        },
      ]
    }) || []
  )
}
export function mask(c: HTMLCanvasElement | ImageBitmap) {
  if (!segmenter) throw Error('Portrait model is still loading')
  const result = segmenter.segment(c)
  try {
    const m = result.confidenceMasks!.at(-1)!
    const data = m.getAsFloat32Array(),
      alpha = new Uint8ClampedArray(data.length)
    for (let i = 0; i < data.length; i++) alpha[i] = Math.round(data[i] * 255)
    return { width: m.width, height: m.height, alpha }
  } finally {
    result.close()
  }
}

export function classify(c: HTMLCanvasElement | ImageBitmap) {
  return (
    classifier?.classify(c).classifications[0]?.categories[0]?.categoryName ||
    ''
  )
}
