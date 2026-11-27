import { models, detect, classify, mask } from './inference'
self.onmessage = async ({ data: { id, kind, image } }) => {
  try {
    if (!image) {
      const result = await models(kind, (progress) =>
        self.postMessage({ id, progress }),
      )
      self.postMessage({ id, result })
      return
    }
    const result =
      kind === 'portrait'
        ? mask(image)
        : { objects: detect(image), scene: classify(image) }
    self.postMessage({ id, result })
  } catch (e) {
    self.postMessage({ id, error: (e as Error).message })
  } finally {
    image?.close()
  }
}
