/**
 * Photo de profil : recadrage carré 300×300 (« cover », centré sur la zone la plus intéressante) puis JPEG.
 * Remplace la transformation que Cloudinary appliquait à l'envoi. L'orientation EXIF est appliquée puis retirée,
 * comme toutes les autres métadonnées (position GPS comprise).
 */
import sharp from "sharp"

export const AVATAR_SIZE = 300
const MAX_INPUT_PIXELS = 40_000_000

export async function cropAvatar(input: Uint8Array): Promise<Buffer> {
  return sharp(input, { limitInputPixels: MAX_INPUT_PIXELS, failOn: "error" })
    .rotate()
    .resize(AVATAR_SIZE, AVATAR_SIZE, { fit: "cover", position: sharp.strategy.attention })
    .jpeg({ quality: 85, mozjpeg: true })
    .toBuffer()
}
