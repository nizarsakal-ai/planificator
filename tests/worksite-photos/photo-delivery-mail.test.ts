/**
 * E-mail d'envoi des photos au client : noms des pièces jointes parlants, logo d'en-tête en image jointe en ligne,
 * signature et expéditeur au nom de l'entreprise émettrice (plus de « GALYA Events » codé en dur).
 */
import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { readFileSync } from "node:fs"
import { describe, it } from "node:test"
import { DELIVERY_LOGO_CONTENT_ID, buildDeliveryMail, deliveryFilenames, deliverySender, filenamePart } from "@/lib/worksite-photos/photo-delivery-mail"
import { deliverWorksitePhotos, deliverySnapshot, type DeliveryBatch, type DeliveryDeps, type DeliveryMessage } from "@/lib/worksite-photos/photo-delivery.service"

const photos = [
  { mimeType: "image/jpeg", truckMatricule: "FQ-643-VZ", phase: "AFTER", shotAt: new Date("2026-11-27T17:26:00Z") },
  { mimeType: "image/jpeg", truckMatricule: "FQ-643-VZ", phase: "AFTER", shotAt: "2026-11-27T17:25:00Z" },
  { mimeType: "image/png", truckMatricule: "FL-129-AM", phase: "BEFORE", shotAt: null },
  { mimeType: "image/jpeg" },
]

describe("noms des pièces jointes", () => {
  it("chantier, engin, moment et rang ; uniques ; sans accent ni espace", () => {
    assert.deepEqual(deliveryFilenames("Mairie d'Alzonne – été", photos), [
      "Mairie-d-Alzonne-ete_FQ-643-VZ_Apres_1.jpg",
      "Mairie-d-Alzonne-ete_FQ-643-VZ_Apres_2.jpg",
      "Mairie-d-Alzonne-ete_FL-129-AM_Avant_1.png",
      "Mairie-d-Alzonne-ete_Photo_1.jpg",
    ])
    const many = deliveryFilenames("X", Array.from({ length: 30 }, () => photos[0]))
    assert.equal(new Set(many).size, 30)
    assert.equal(filenamePart("  ///  "), "")
    assert.deepEqual(deliveryFilenames("///", [photos[3]]), ["Chantier_Photo_1.jpg"])
  })
})

describe("contenu de l'e-mail", () => {
  it("texte et HTML : chantier, liste des fichiers, signature de l'entreprise ; logo par cid si présent", () => {
    const filenames = deliveryFilenames("MAIRIE ALZONNE", photos)
    const mail = buildDeliveryMail({ worksiteName: "MAIRIE\nALZONNE", company: { name: "GALYA EVENTS", hasLogo: true }, photos, filenames })
    assert.equal(mail.subject, "Photos du chantier — MAIRIE ALZONNE")
    assert.match(mail.text, /les 4 photos validées du chantier MAIRIE ALZONNE/)
    assert.match(mail.text, /- MAIRIE-ALZONNE_FQ-643-VZ_Apres_1\.jpg : engin FQ-643-VZ, après chantier, 27\/11\/2026/)
    assert.match(mail.text, /Cordialement,\nGALYA EVENTS$/)
    assert.match(mail.html, new RegExp(`<img src="cid:${DELIVERY_LOGO_CONTENT_ID}" alt="GALYA EVENTS"`))
    for (const name of filenames) assert.ok(mail.html.includes(name), name)
    assert.match(mail.html, /Avant chantier/)
    const sansLogo = buildDeliveryMail({ worksiteName: "A", company: { name: "Noisac Structures", hasLogo: false }, photos: [photos[0]], filenames: ["a.jpg"] })
    assert.doesNotMatch(sansLogo.html, /cid:/)
    assert.match(sansLogo.html, /Noisac Structures/)
    assert.match(sansLogo.text, /la photo validée du chantier A/)
    assert.doesNotMatch(sansLogo.text + sansLogo.html, /GALYA/)
  })
  it("HTML échappé : un nom de chantier ou d'entreprise ne peut pas injecter de balise", () => {
    const mail = buildDeliveryMail({ worksiteName: `<script>x</script> & "co"`, company: { name: "<b>Evil</b>", hasLogo: false }, photos: [photos[0]], filenames: ["<img>.jpg"] })
    assert.doesNotMatch(mail.html, /<script>|<b>Evil|<img>\.jpg/)
    assert.match(mail.html, /&lt;script&gt;x&lt;\/script&gt; &amp; &quot;co&quot;/)
  })
})

describe("expéditeur", () => {
  it("nom de l'entreprise sur l'adresse de Planificator ; variable dédiée prioritaire ; nom nettoyé", () => {
    assert.equal(deliverySender({ name: "GALYA EVENTS", hasLogo: true }, undefined), "GALYA EVENTS <noreply@planificatorpro.fr>")
    assert.equal(deliverySender({ name: "GALYA EVENTS", hasLogo: true }, "  Photos <photos@galyaevents.fr> "), "Photos <photos@galyaevents.fr>")
    assert.equal(deliverySender({ name: `Evil" <x@y.z>,\r\nBcc: a@b.c`, hasLogo: false }, ""), "Evil x@y.z Bcc a@b.c <noreply@planificatorpro.fr>")
    assert.equal(deliverySender(null, undefined), "Planificator <noreply@planificatorpro.fr>")
  })
  it("la route n'a plus d'expéditeur ni de signature GALYA codés en dur", () => {
    const route = readFileSync("src/app/api/worksite-photos/worksites/[worksiteId]/delivery-preview/route.ts", "utf8")
    const service = readFileSync("src/lib/worksite-photos/photo-delivery.service.ts", "utf8")
    assert.doesNotMatch(route + service, /GALYA|galyaevents/i)
    assert.match(route, /deliverySender\(/)
  })
})

describe("service d'envoi", () => {
  it("pièces jointes nommées, logo ajouté en ligne en dernier, HTML transmis ; l'empreinte du lot ne dépend pas de l'entreprise", async () => {
    const bytes = Buffer.from("synthetic photo")
    const sha256 = createHash("sha256").update(bytes).digest("hex")
    const batch: DeliveryBatch = {
      worksiteName: "MAIRIE ALZONNE",
      recipients: [{ label: null, email: "client@example.test" }],
      photos: [0, 1].map((i) => ({ id: `p${i}`, driveFileId: `p${i}`, mimeType: "image/jpeg", sizeBytes: bytes.length, sha256, deliveryClaim: null, truckMatricule: "FQ-643-VZ", phase: "AFTER", shotAt: new Date("2026-11-27T17:26:00Z") })),
    }
    const snapshot = deliverySnapshot(batch)
    const logoPng = Buffer.from("fake-png")
    const withCompany = { ...batch, company: { name: "GALYA EVENTS", logoPng } }
    assert.equal(deliverySnapshot(withCompany), snapshot)
    const messages: DeliveryMessage[] = []
    const deps: DeliveryDeps = {
      storage: { async download() { return { stream: new ReadableStream({ start(c) { c.enqueue(bytes); c.close() } }), contentType: "image/jpeg", contentLength: bytes.length } } },
      async claim() { return "claim-1" },
      async send(message) { messages.push(message); return { acceptedId: "ok" } },
      async release() {},
      async finish() {},
    }
    assert.deepEqual(await deliverWorksitePhotos("c", withCompany, snapshot, deps), { photoCount: 2 })
    assert.deepEqual(messages[0].attachments.map((a) => [a.filename, a.contentId ?? null]), [
      ["MAIRIE-ALZONNE_FQ-643-VZ_Apres_1.jpg", null],
      ["MAIRIE-ALZONNE_FQ-643-VZ_Apres_2.jpg", null],
      ["logo.png", DELIVERY_LOGO_CONTENT_ID],
    ])
    assert.equal(messages[0].attachments[2].content, logoPng.toString("base64"))
    assert.match(messages[0].html, /cid:logo-entreprise/)
    await deliverWorksitePhotos("c", batch, snapshot, deps)
    assert.equal(messages[1].attachments.length, 2)
    assert.doesNotMatch(messages[1].html, /cid:/)
  })
})
