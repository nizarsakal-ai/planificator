import sharp from "sharp"
import { CopilotInputError, type CopilotImage } from "@/lib/copilot/copilot.core"

/**
 * Minimisation (AITD §5) : retire côté serveur les métadonnées de la photo jointe à l'assistant (EXIF : position GPS,
 * date, appareil…) avant tout envoi à l'IA. `rotate()` applique l'orientation EXIF à l'image puis sharp n'écrit aucune
 * métadonnée en sortie (comportement par défaut, sans `withMetadata`). Le format d'origine est conservé.
 * Photo illisible : refus (jamais d'envoi de l'original, qui garderait ses métadonnées).
 */
export async function stripCopilotImageMetadata(image: CopilotImage): Promise<CopilotImage> {
  let out: Buffer
  try {
    const pipeline = sharp(Buffer.from(image.data, "base64"), { failOn: "error" }).rotate()
    out = await (image.mediaType === "image/png"
      ? pipeline.png()
      : image.mediaType === "image/webp"
        ? pipeline.webp()
        : pipeline.jpeg({ quality: 90 })
    ).toBuffer()
  } catch {
    throw new CopilotInputError("Photo illisible.")
  }
  return { mediaType: image.mediaType, data: out.toString("base64") }
}
