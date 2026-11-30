/** Longest side of a stored cover: big enough for a card, small enough to keep. */
export const COVER_MAX_PX = 640

/**
 * A picked image becomes a JPEG no larger than {@link COVER_MAX_PX} on its long
 * side, so a phone photo does not sit in the database at full size. When the
 * browser cannot decode or encode the file, the original is kept rather than
 * losing the picture altogether.
 */
export async function coverFromFile(file: File): Promise<Blob> {
  if (!file.type.startsWith('image/')) throw new Error('That file is not an image.')

  const bitmap = await createImageBitmap(file).catch(() => null)
  if (!bitmap) return file

  const scale = Math.min(1, COVER_MAX_PX / Math.max(bitmap.width, bitmap.height))
  const width = Math.max(1, Math.round(bitmap.width * scale))
  const height = Math.max(1, Math.round(bitmap.height * scale))

  try {
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const ctx = canvas.getContext('2d')
    if (!ctx) return file
    ctx.drawImage(bitmap, 0, 0, width, height)
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.86))
    return blob ?? file
  } finally {
    bitmap.close?.()
  }
}
