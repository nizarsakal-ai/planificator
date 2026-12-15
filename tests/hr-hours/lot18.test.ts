/**
 * Heures RH, lot 18 : pièces jointes de la messagerie interne — règles pures (type reconnu par le contenu, taille, nom)
 * et câblage (migration additive, action d'envoi, route de téléchargement protégée, écran).
 */
import assert from "node:assert/strict"
import { readFileSync, readdirSync } from "node:fs"
import { describe, it } from "node:test"
import {
  ATTACHMENT_LABEL, CHAT_ERRORS, COMPANY_ATTACHMENT_QUOTA, MAX_ATTACHMENT_BYTES, formatAttachmentSize, planAttachment, planAttachmentName,
  planOptionalBody, sniffAttachment,
} from "@/lib/hr-hours/staff-chat.core"

const bytes = (...head: number[]) => new Uint8Array([...head, ...new Array(32).fill(0x20)])
const PDF = bytes(0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37)
const JPEG = bytes(0xff, 0xd8, 0xff, 0xe0)
const PNG = bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)
const WEBP = bytes(0x52, 0x49, 0x46, 0x46, 0x10, 0, 0, 0, 0x57, 0x45, 0x42, 0x50)
const read = (p: string) => readFileSync(p, "utf8")

describe("type reconnu par le contenu", () => {
  it("PDF, JPEG, PNG et WebP sont reconnus d'après leurs premiers octets", () => {
    assert.deepEqual([PDF, JPEG, PNG, WEBP].map(sniffAttachment), ["application/pdf", "image/jpeg", "image/png", "image/webp"])
  })
  it("tout le reste est refusé, quel que soit le nom : HTML, SVG, ZIP, texte, fichier RIFF non WebP", () => {
    const enc = (s: string) => new TextEncoder().encode(s)
    for (const b of [enc("<html><script>x</script>"), enc("<svg xmlns='http://www.w3.org/2000/svg'/>"), bytes(0x50, 0x4b, 0x03, 0x04), enc("bonjour"), bytes(0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x41, 0x56, 0x49, 0x20), new Uint8Array(0)]) {
      assert.equal(sniffAttachment(b), null)
    }
    assert.deepEqual(planAttachment("facture.pdf", enc("<html>")), { ok: false, error: CHAT_ERRORS.attachmentType })
  })
})

describe("contrôle d'une pièce jointe", () => {
  it("taille : vide refusé, 3 Mo acceptés, un octet de plus refusé", () => {
    assert.deepEqual(planAttachment("a.pdf", new Uint8Array(0)), { ok: false, error: CHAT_ERRORS.attachmentType })
    const max = new Uint8Array(MAX_ATTACHMENT_BYTES); max.set(PDF)
    assert.equal(planAttachment("a.pdf", max).ok, true)
    const over = new Uint8Array(MAX_ATTACHMENT_BYTES + 1); over.set(PDF)
    assert.deepEqual(planAttachment("a.pdf", over), { ok: false, error: CHAT_ERRORS.attachmentSize })
    assert.equal(MAX_ATTACHMENT_BYTES, 3 * 1024 * 1024)
    assert.equal(COMPANY_ATTACHMENT_QUOTA, 500 * 1024 * 1024)
  })
  it("le nom garde ce que la personne a écrit, mais prend l'extension du type réel", () => {
    assert.deepEqual(planAttachment("Arrêt maladie.pdf", PDF), { ok: true, value: { name: "Arrêt maladie.pdf", type: "application/pdf", size: PDF.length } })
    assert.equal(planAttachmentName("photo.pdf", "image/png"), "photo.png")
    assert.equal(planAttachmentName("scan", "image/jpeg"), "scan.jpg")
    assert.equal(planAttachmentName("chantier.JPEG", "image/jpeg"), "chantier.jpg")
  })
  it("le nom perd tout chemin, caractère de contrôle ou guillemet, et ne dépasse pas 120 caractères", () => {
    assert.equal(planAttachmentName("C:\\Users\\moi\\Bureau\\note.pdf", "application/pdf"), "note.pdf")
    assert.equal(planAttachmentName("../../etc/passwd", "application/pdf"), "passwd.pdf")
    assert.equal(planAttachmentName('a"b\u0000c\nd.pdf', "application/pdf"), "abc d.pdf")
    assert.equal(planAttachmentName("", "image/webp"), "piece-jointe.webp")
    assert.equal(planAttachmentName(".pdf", "application/pdf"), "piece-jointe.pdf")
    const long = planAttachmentName(`${"é".repeat(300)}.pdf`, "application/pdf")
    assert.equal(long.length, 120)
    assert.ok(long.endsWith(".pdf"))
  })
})

describe("texte d'un message avec pièce jointe", () => {
  it("facultatif avec une pièce jointe, obligatoire sans", () => {
    assert.deepEqual(planOptionalBody("   ", true), { ok: true, value: "" })
    assert.deepEqual(planOptionalBody(" Voici le PDF ", true), { ok: true, value: "Voici le PDF" })
    assert.deepEqual(planOptionalBody("   ", false), { ok: false, error: CHAT_ERRORS.body })
    assert.deepEqual(planOptionalBody("x".repeat(2001), true), { ok: false, error: CHAT_ERRORS.body })
  })
  it("tailles lisibles et libellé d'aperçu", () => {
    assert.deepEqual([formatAttachmentSize(300), formatAttachmentSize(350 * 1024), formatAttachmentSize(1.25 * 1024 * 1024)], ["1 ko", "350 ko", "1,3 Mo"])
    assert.equal(ATTACHMENT_LABEL, "Pièce jointe")
  })
})

describe("câblage", () => {
  const dir = readdirSync("prisma/migrations").filter((d) => d.endsWith("_hr_staff_message_attachments"))
  const sql = dir.length === 1 ? read(`prisma/migrations/${dir[0]}/migration.sql`) : ""
  it("une seule migration, placée après celle du lot 16, additive (colonnes facultatives, nouvelle table)", () => {
    assert.equal(dir.length, 1)
    const all = readdirSync("prisma/migrations").filter((d) => /^\d{14}_/.test(d)).sort()
    assert.ok(all.indexOf(dir[0]) > all.indexOf("20261218090000_hr_staff_message_edit_delete"))
    assert.doesNotMatch(sql, /ADD COLUMN[^;]*NOT NULL/)
    assert.doesNotMatch(sql, /DROP (TABLE|COLUMN)|^\s*(UPDATE|DELETE FROM)\b/m)
    assert.match(sql, /CREATE TABLE "staff_message_files"/)
    assert.match(sql, /ON DELETE NO ACTION/)
    assert.doesNotMatch(sql, /ON DELETE CASCADE/)
    assert.match(sql, /'application\/pdf', 'image\/jpeg', 'image\/png', 'image\/webp'/)
    assert.match(sql, /BETWEEN 1 AND 3145728/)
  })
  it("le schéma Prisma décrit la pièce jointe et son contenu, sans suppression en cascade ; la purge efface les deux", () => {
    const schema = read("prisma/schema.prisma")
    assert.match(schema, /attachmentName String\?\s+attachmentType String\?\s+attachmentSize Int\?/)
    assert.match(schema, /model StaffMessageFile \{[^}]*bytes\s+Bytes[^}]*onDelete: NoAction[^}]*@@map\("staff_message_files"\)/)
    const purge = read("src/lib/hr-hours/staff-message-retention.ts")
    assert.match(purge, /DELETE FROM "staff_message_files" WHERE "messageId" IN \(SELECT "id" FROM "expired"\)/)
  })
  it("l'action d'envoi contrôle la taille avant de lire le fichier et passe le fichier au service", () => {
    const action = read("src/lib/actions/hr-messaging.actions.ts")
    assert.match(action, /upload\.size > MAX_ATTACHMENT_BYTES\) return \{ ok: false, error: CHAT_ERRORS\.attachmentSize/)
    assert.ok(action.indexOf("upload.size > MAX_ATTACHMENT_BYTES") < action.indexOf("upload.arrayBuffer()"))
    assert.match(action, /chat\.postMessage\(prisma, self, id\(form, "conversationId"\), body, serverNow\(\), file\)/)
  })
  it("la route de téléchargement exige la session, la participation, et interdit tout script", () => {
    const route = read("src/app/(dashboard)/messagerie/[id]/pieces/[messageId]/route.ts")
    assert.match(route, /isHrMessagingEnabled\(\)\) return none\(404\)/)
    assert.match(route, /UNAUTHENTICATED"\) return none\(401\)/)
    assert.match(route, /readAttachment\(prisma, self, id, messageId\)/)
    assert.match(route, /"X-Content-Type-Options": "nosniff"/)
    assert.match(route, /default-src 'none'.*sandbox/)
    assert.match(route, /private, no-store/)
  })
  it("le service ne relit jamais le contenu en listant les messages ; la suppression efface le fichier", () => {
    const service = read("src/lib/hr-hours/staff-chat.service.ts")
    const select = service.match(/const MESSAGE_SELECT = \{[^\n]*/)?.[0] ?? ""
    assert.doesNotMatch(select, /file|bytes/)
    assert.match(service, /staffMessageFile\.deleteMany\(\{ where: \{ messageId, companyId: self\.companyId \} \}\)/)
    assert.match(service, /attachmentName: null, attachmentType: null, attachmentSize: null/)
    assert.match(service, /COMPANY_ATTACHMENT_QUOTA/)
  })
  it("l'écran propose de joindre un fichier, refuse un fichier trop lourd avant l'envoi et affiche la pièce jointe", () => {
    const ui = read("src/components/hr-hours/ChatThread.tsx")
    assert.match(ui, /type="file" name="file" accept=\{ACCEPT\}/)
    assert.match(ui, /application\/pdf,image\/jpeg,image\/png,image\/webp/)
    assert.match(ui, /f\.size > MAX_FILE_BYTES/)
    assert.match(ui, /required=\{!picked\}/)
    assert.match(ui, /\/messagerie\/\$\{conversationId\}\/pieces\/\$\{messageId\}/)
    assert.match(ui, /alt=\{`Image jointe : \$\{attachment\.name\}`\}/)
    assert.match(ui, /sa pièce jointe seront effacés/)
  })
})
