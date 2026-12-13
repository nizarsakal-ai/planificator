/** Minimisation (AITD §5) : la photo jointe à l'assistant perd ses métadonnées (EXIF, GPS) avant l'envoi à l'IA. */
process.env.DATABASE_URL ??= "postgresql://test:test@localhost:5432/test"

import { describe, it } from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import sharp from "sharp"
import { CopilotInputError, parseImage } from "@/lib/copilot/copilot.core"
import { stripCopilotImageMetadata } from "@/lib/copilot/copilot-image"

async function jpegWithExif(): Promise<string> {
  const buf = await sharp({ create: { width: 32, height: 16, channels: 3, background: { r: 200, g: 120, b: 40 } } })
    .jpeg()
    .withMetadata({ orientation: 6, exif: { IFD0: { Make: "AppareilTest", Model: "ModeleSecret", Copyright: "Position 45.1234N" } } })
    .toBuffer()
  return buf.toString("base64")
}

describe("photo de l'assistant : métadonnées retirées", () => {
  it("la photo générée porte bien des EXIF (contrôle du test)", async () => {
    const meta = await sharp(Buffer.from(await jpegWithExif(), "base64")).metadata()
    assert.ok(meta.exif && meta.exif.length > 0)
    assert.equal(meta.orientation, 6)
  })

  it("JPEG : plus d'EXIF ni d'orientation, image redressée, format conservé", async () => {
    const image = parseImage({ mediaType: "image/jpeg", data: await jpegWithExif() })!
    const out = await stripCopilotImageMetadata(image)
    assert.equal(out.mediaType, "image/jpeg")
    const buf = Buffer.from(out.data, "base64")
    assert.doesNotMatch(buf.toString("latin1"), /AppareilTest|ModeleSecret|45\.1234N|Exif/)
    const meta = await sharp(buf).metadata()
    assert.equal(meta.exif, undefined)
    assert.equal(meta.orientation, undefined)
    assert.equal(meta.format, "jpeg")
    // Orientation 6 appliquée : largeur et hauteur échangées.
    assert.equal(meta.width, 16)
    assert.equal(meta.height, 32)
    // Toujours acceptée par la validation de l'assistant.
    assert.deepEqual(parseImage(out), out)
  })

  it("PNG et WebP gardent leur format", async () => {
    for (const [mediaType, fmt] of [["image/png", "png"], ["image/webp", "webp"]] as const) {
      const pipeline = sharp({ create: { width: 8, height: 8, channels: 3, background: "#123456" } }).withMetadata({ exif: { IFD0: { Make: "AppareilTest" } } })
      const buf = await (fmt === "png" ? pipeline.png() : pipeline.webp()).toBuffer()
      const out = await stripCopilotImageMetadata({ mediaType, data: buf.toString("base64") })
      const meta = await sharp(Buffer.from(out.data, "base64")).metadata()
      assert.equal(out.mediaType, mediaType)
      assert.equal(meta.format, fmt)
      assert.equal(meta.exif, undefined)
    }
  })

  it("photo illisible : refus, jamais d'envoi de l'original", async () => {
    await assert.rejects(() => stripCopilotImageMetadata({ mediaType: "image/jpeg", data: "/9j/" + "A".repeat(200) }), CopilotInputError)
  })

  it("la route retire les métadonnées avant d'appeler l'IA", () => {
    const src = readFileSync("src/app/api/assistant/copilote/route.ts", "utf8")
    const strip = src.indexOf("stripCopilotImageMetadata(image)")
    assert.ok(strip > 0)
    assert.ok(strip < src.indexOf("runCopilot(createAnthropicExtractionClient"))
  })
})
