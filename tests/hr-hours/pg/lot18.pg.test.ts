/**
 * Heures RH, lot 18 sur une base PostgreSQL JETABLE, jeu SYNTHÉTIQUE : pièces jointes de la messagerie interne —
 * envoi, lecture réservée aux participants, suppression par l'auteur, purge d'un an, quota et bornes en base.
 * Exécution : TEST_PG_ADMIN_URL=postgresql://postgres@127.0.0.1:5432/postgres \
 *   sh tests/billing/pg/with-disposable-db.sh hr_lot18 npm run test:hr-lot18:pg
 */
import assert from "node:assert/strict"
import { after, before, describe, it } from "node:test"
import { PrismaClient } from "@prisma/client"
import { ATTACHMENT_LABEL, CHAT_ERRORS, COMPANY_ATTACHMENT_QUOTA, DELETED_LABEL, MAX_ATTACHMENT_BYTES } from "@/lib/hr-hours/staff-chat.core"
import * as chat from "@/lib/hr-hours/staff-chat.service"
import { purgeExpiredStaffMessages } from "@/lib/hr-hours/staff-message-retention"

const db = new PrismaClient()
const me = (n: string, companyId = "coA") => ({ companyId, userId: `u${n}`, employeeId: `e${n}` })
const ANA = me("A"), LEO = me("A2"), ZOE = me("A3"), BOB = me("B", "coB")
const t = (iso: string) => new Date(iso)
const ok = <T>(r: { ok: true; value: T } | { ok: false; error: string }): T => { assert.ok(r.ok, r.ok ? "" : r.error); return (r as { ok: true; value: T }).value }
const refused = (r: { ok: boolean; error?: string }, error: string) => assert.deepEqual(r, { ok: false, error })
const rejects = (p: Promise<unknown>, pattern: RegExp) => assert.rejects(p, (e: Error) => pattern.test(e.message))
const pdf = (n = 64) => { const b = new Uint8Array(n).fill(0x20); b.set([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31]); return b }
const png = () => { const b = new Uint8Array(48).fill(1); b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]); return b }
const files = () => db.staffMessageFile.count()
let direct = "", group = "", otherCo = "", mPdf = "", mPng = ""

before(async () => {
  for (const sqlText of [
    `INSERT INTO companies(id,name,slug,"updatedAt") VALUES ('coA','A','a',now()),('coB','B','b',now())`,
    `INSERT INTO users(id,email,password,"updatedAt") VALUES ('uA','a@x.test','x',now()),('uA2','a2@x.test','x',now()),('uA3','a3@x.test','x',now()),('uB','b@x.test','x',now()),('uB2','b2@x.test','x',now())`,
    `INSERT INTO employees(id,"userId","companyId","firstName","lastName",role,active,"updatedAt") VALUES
      ('eA','uA','coA','Ana','Martin','ADMIN',true,now()),('eA2','uA2','coA','Léo','Petit','EMPLOYEE',true,now()),('eA3','uA3','coA','Zoé','Roux','EMPLOYEE',true,now()),
      ('eB','uB','coB','Bob','Durand','ADMIN',true,now()),('eB2','uB2','coB','Lou','Brun','EMPLOYEE',true,now())`,
  ]) await db.$executeRawUnsafe(sqlText)
  direct = ok(await chat.openDirect(db, ANA, "eA2"))
  group = ok(await chat.createGroup(db, ANA, "Chantier Nord", ["eA2", "eA3"]))
  otherCo = ok(await chat.openDirect(db, BOB, "eB2"))
})
after(async () => { await db.$disconnect() })

describe("envoyer une pièce jointe", () => {
  it("un PDF sans texte : le message est créé, le fil montre la pièce jointe, l'aperçu dit « Pièce jointe »", async () => {
    mPdf = ok(await chat.postMessage(db, ANA, direct, "   ", t("2026-12-10T09:00:00Z"), { name: "Arrêt de travail.pdf", bytes: pdf() }))
    const view = await chat.openThread(db, LEO, direct, t("2026-12-10T09:01:00Z"))
    assert.deepEqual(view?.messages.map((m) => [m.body, m.attachment]), [["", { name: "Arrêt de travail.pdf", type: "application/pdf", size: 64 }]])
    const list = await chat.listConversations(db, LEO)
    assert.equal(list.find((c) => c.id === direct)?.lastPreview, ATTACHMENT_LABEL)
  })
  it("une image avec un texte, dont le nom trompeur prend l'extension réelle ; relève : la pièce jointe arrive aussi", async () => {
    mPng = ok(await chat.postMessage(db, LEO, direct, "Photo du mur", t("2026-12-10T09:02:00Z"), { name: "mur.pdf", bytes: png() }))
    const fresh = await chat.pollThread(db, ANA, direct, t("2026-12-10T09:01:00Z"), t("2026-12-10T09:03:00Z"))
    assert.deepEqual(fresh?.map((m) => [m.body, m.attachment?.name, m.attachment?.type]), [["Photo du mur", "mur.png", "image/png"]])
    assert.equal((await chat.listConversations(db, ANA)).find((c) => c.id === direct)?.lastPreview, "Photo du mur")
  })
  it("fichier d'un type refusé ou trop lourd : rien n'est créé", async () => {
    const before = await db.staffMessage.count()
    refused(await chat.postMessage(db, ANA, direct, "", t("2026-12-10T09:04:00Z"), { name: "page.pdf", bytes: new TextEncoder().encode("<html><script></script>") }), CHAT_ERRORS.attachmentType)
    const big = new Uint8Array(MAX_ATTACHMENT_BYTES + 1); big.set(pdf())
    refused(await chat.postMessage(db, ANA, direct, "Gros fichier", t("2026-12-10T09:04:00Z"), { name: "gros.pdf", bytes: big }), CHAT_ERRORS.attachmentSize)
    refused(await chat.postMessage(db, ANA, direct, "  ", t("2026-12-10T09:04:00Z")), CHAT_ERRORS.body)
    assert.equal(await db.staffMessage.count(), before)
    assert.equal(await files(), 2)
  })
  it("une personne hors de la conversation ne peut pas y envoyer de pièce jointe", async () => {
    refused(await chat.postMessage(db, ZOE, direct, "", t("2026-12-10T09:04:00Z"), { name: "x.pdf", bytes: pdf() }), CHAT_ERRORS.conversation)
    refused(await chat.postMessage(db, BOB, direct, "", t("2026-12-10T09:04:00Z"), { name: "x.pdf", bytes: pdf() }), CHAT_ERRORS.conversation)
    assert.equal(await files(), 2)
  })
})

describe("ouvrir une pièce jointe", () => {
  it("les participants lisent le contenu exact, avec le nom et le type enregistrés", async () => {
    for (const who of [ANA, LEO]) {
      const f = await chat.readAttachment(db, who, direct, mPdf)
      assert.deepEqual([f?.name, f?.type, Buffer.from(f?.bytes ?? []).equals(Buffer.from(pdf()))], ["Arrêt de travail.pdf", "application/pdf", true])
    }
  })
  it("non-participant, autre société, mauvaise conversation, message sans pièce jointe : rien", async () => {
    assert.equal(await chat.readAttachment(db, ZOE, direct, mPdf), null)
    assert.equal(await chat.readAttachment(db, BOB, direct, mPdf), null)
    assert.equal(await chat.readAttachment(db, BOB, otherCo, mPdf), null)
    assert.equal(await chat.readAttachment(db, ZOE, group, mPdf), null)
    const plain = ok(await chat.postMessage(db, ANA, group, "Sans pièce jointe", t("2026-12-10T09:05:00Z")))
    assert.equal(await chat.readAttachment(db, ANA, group, plain), null)
  })
})

describe("modifier ou supprimer un message avec pièce jointe", () => {
  it("son texte peut être vidé, la pièce jointe reste", async () => {
    ok(await chat.editMessage(db, LEO, direct, mPng, "   ", t("2026-12-10T09:06:00Z")))
    const m = (await chat.openThread(db, ANA, direct, t("2026-12-10T09:07:00Z")))?.messages.find((x) => x.id === mPng)
    assert.deepEqual([m?.body, m?.edited, m?.attachment?.name], ["", true, "mur.png"])
  })
  it("la suppression efface le fichier de la base et sa description ; il ne s'ouvre plus", async () => {
    ok(await chat.deleteMessage(db, ANA, direct, mPdf, t("2026-12-10T09:08:00Z")))
    assert.equal(await db.staffMessageFile.count({ where: { messageId: mPdf } }), 0)
    const r = await db.staffMessage.findUniqueOrThrow({ where: { id: mPdf }, select: { body: true, attachmentName: true, attachmentType: true, attachmentSize: true, deletedAt: true } })
    assert.deepEqual([r.body, r.attachmentName, r.attachmentType, r.attachmentSize, r.deletedAt?.toISOString()], ["", null, null, null, "2026-12-10T09:08:00.000Z"])
    assert.equal(await chat.readAttachment(db, LEO, direct, mPdf), null)
    const m = (await chat.openThread(db, LEO, direct, t("2026-12-10T09:09:00Z")))?.messages.find((x) => x.id === mPdf)
    assert.deepEqual([m?.deleted, m?.attachment], [true, null])
    assert.notEqual((await chat.listConversations(db, LEO)).find((c) => c.id === direct)?.lastPreview, DELETED_LABEL)
  })
})

describe("quota, purge et bornes en base", () => {
  it("au-delà de l'espace réservé de la société, l'envoi est refusé ; une autre société n'est pas touchée", async () => {
    await db.$executeRawUnsafe(`INSERT INTO staff_messages(id,"companyId","conversationId","authorId",body,"createdAt","attachmentName","attachmentType","attachmentSize")
      SELECT 'q' || g, 'coA', '${group}', 'eA', 'ancien', now(), 'q.pdf', 'application/pdf', 3145728 FROM generate_series(1, ${Math.ceil(COMPANY_ATTACHMENT_QUOTA / 3145728)}) g`)
    refused(await chat.postMessage(db, ANA, group, "", t("2026-12-10T09:10:00Z"), { name: "x.pdf", bytes: pdf() }), CHAT_ERRORS.attachmentQuota)
    ok(await chat.postMessage(db, BOB, otherCo, "", t("2026-12-10T09:10:00Z"), { name: "x.pdf", bytes: pdf() }))
    await db.$executeRawUnsafe(`DELETE FROM staff_messages WHERE id LIKE 'q%'`)
    ok(await chat.postMessage(db, ANA, group, "", t("2026-12-10T09:11:00Z"), { name: "x.pdf", bytes: pdf() }))
  })
  it("la purge d'un an supprime aussi le contenu des pièces jointes", async () => {
    const old = ok(await chat.postMessage(db, ANA, group, "Vieux plan", t("2026-12-10T09:12:00Z"), { name: "plan.pdf", bytes: pdf() }))
    await db.$executeRawUnsafe(`UPDATE staff_messages SET "createdAt" = now() - interval '400 days' WHERE id = '${old}'`)
    assert.equal(await db.staffMessageFile.count({ where: { messageId: old } }), 1)
    await purgeExpiredStaffMessages(db)
    assert.equal(await db.staffMessage.count({ where: { id: old } }), 0)
    assert.equal(await db.staffMessageFile.count({ where: { messageId: old } }), 0)
  })
  it("la base refuse une description incomplète, un type non autorisé, un fichier trop gros ou un message vide sans pièce jointe", async () => {
    const set = (id: string, change: string) => db.$executeRawUnsafe(`UPDATE staff_messages SET ${change} WHERE id = '${id}'`)
    await rejects(set(mPng, `"attachmentType" = NULL`), /staff_messages_attachment_bound/)
    await rejects(set(mPng, `"attachmentType" = 'text/html'`), /staff_messages_attachment_bound/)
    await rejects(set(mPng, `"attachmentSize" = 3145729`), /staff_messages_attachment_bound/)
    await rejects(set(mPng, `"attachmentName" = NULL, "attachmentType" = NULL, "attachmentSize" = NULL`), /staff_messages_body_bound/)
    await rejects(set(mPdf, `"attachmentName" = 'x.pdf', "attachmentType" = 'application/pdf', "attachmentSize" = 10`), /staff_messages_body_bound/)
    await rejects(db.$executeRawUnsafe(`INSERT INTO staff_message_files("messageId","companyId",bytes) VALUES ('${mPng}x','coA','')`), /staff_message_files_size_bound|staff_message_files_messageId_fkey/)
  })
})
