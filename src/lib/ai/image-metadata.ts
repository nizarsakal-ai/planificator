/** Retrait des métadonnées d'une image avant envoi à l'IA (AITD §5). Voir aussi `document-minimization.ts`. */

export class ImageMetadataError extends Error { constructor() { super("Image illisible."); this.name = "ImageMetadataError" } }

export type MinimizableImageType = "image/jpeg" | "image/png" | "image/webp"

/**
 * Image ré-encodée sans métadonnées : `rotate()` applique l'orientation EXIF, puis sharp n'écrit aucune métadonnée
 * (comportement par défaut, sans `withMetadata`). Format conservé. Illisible : `ImageMetadataError` (l'appelant
 * n'envoie jamais l'original, qui garderait ses métadonnées).
 */
export async function stripImageMetadata(buf: Buffer, mediaType: MinimizableImageType): Promise<Buffer> {
  try {
    const { default: sharp } = await import("sharp")
    const pipeline = sharp(buf, { failOn: "error" }).rotate()
    return await (mediaType === "image/png" ? pipeline.png() : mediaType === "image/webp" ? pipeline.webp() : pipeline.jpeg({ quality: 90 })).toBuffer()
  } catch {
    throw new ImageMetadataError()
  }
}
