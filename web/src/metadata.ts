import exif from 'piexifjs'
async function binary(blob: Blob) {
  const bytes = new Uint8Array(await blob.arrayBuffer())
  let out = ''
  for (let i = 0; i < bytes.length; i += 8192)
    out += String.fromCharCode(...bytes.subarray(i, i + 8192))
  return out
}
export async function metadata(
  blob: Blob,
  w: number,
  h: number,
  source?: Blob,
  position?: { lat: number; lon: number },
) {
  if (blob.type !== 'image/jpeg') return blob
  const tags: Parameters<typeof exif.dump>[0] = {
    '0th': {
      [exif.ImageIFD.Orientation]: 1,
      [exif.ImageIFD.ImageWidth]: w,
      [exif.ImageIFD.ImageLength]: h,
    },
    Exif: {},
    GPS: {},
  }
  if (source?.type === 'image/jpeg') {
    const original = exif.load(await binary(source))
    for (const tag of [exif.ImageIFD.Make, exif.ImageIFD.Model])
      if (original['0th']?.[tag] !== undefined)
        tags['0th']![tag] = original['0th'][tag]
    for (const tag of [
      exif.ExifIFD.DateTimeOriginal,
      exif.ExifIFD.ExposureTime,
      exif.ExifIFD.FNumber,
      exif.ExifIFD.ISOSpeedRatings,
      exif.ExifIFD.FocalLength,
    ])
      if (original.Exif?.[tag] !== undefined)
        tags.Exif![tag] = original.Exif[tag]
  }
  if (position) {
    tags.GPS = {
      [exif.GPSIFD.GPSLatitudeRef]: position.lat < 0 ? 'S' : 'N',
      [exif.GPSIFD.GPSLatitude]: exif.GPSHelper.degToDmsRational(
        Math.abs(position.lat),
      ),
      [exif.GPSIFD.GPSLongitudeRef]: position.lon < 0 ? 'W' : 'E',
      [exif.GPSIFD.GPSLongitude]: exif.GPSHelper.degToDmsRational(
        Math.abs(position.lon),
      ),
    }
  }
  const result = exif.insert(exif.dump(tags), await binary(blob))
  return new Blob([Uint8Array.from(result, (c) => c.charCodeAt(0))], {
    type: blob.type,
  })
}
