import { restoreGlass } from './window-clean'
self.onmessage = ({ data: { image, strength } }) => {
  try {
    const c = new OffscreenCanvas(image.width, image.height),
      ctx = c.getContext('2d')!
    ctx.drawImage(image, 0, 0)
    const pixels = ctx.getImageData(0, 0, c.width, c.height)
    ctx.putImageData(restoreGlass(pixels, strength), 0, 0)
    const output = c.transferToImageBitmap()
    self.postMessage({ output }, [output] as any)
  } catch (e) {
    self.postMessage({ error: (e as Error).message })
  } finally {
    image.close()
  }
}
