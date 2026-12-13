import { stripImageMetadata } from "@/lib/ai/image-metadata"
import { CopilotInputError, type CopilotImage } from "@/lib/copilot/copilot.core"

/**
 * Minimisation (AITD §5) : retire côté serveur les métadonnées de la photo jointe à l'assistant (EXIF : position GPS,
 * date, appareil…) avant tout envoi à l'IA, toujours (sans interrupteur). Outil commun : `stripImageMetadata`
 * (orientation appliquée, aucune métadonnée écrite, format d'origine conservé).
 * Photo illisible : refus (jamais d'envoi de l'original, qui garderait ses métadonnées).
 */
export async function stripCopilotImageMetadata(image: CopilotImage): Promise<CopilotImage> {
  let out: Buffer
  try {
    out = await stripImageMetadata(Buffer.from(image.data, "base64"), image.mediaType)
  } catch {
    throw new CopilotInputError("Photo illisible.")
  }
  return { mediaType: image.mediaType, data: out.toString("base64") }
}
