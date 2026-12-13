/**
 * RGPD : effacement des extraits d'e-mails (demandes clients non transformées, extraits Booking) sur une base PostgreSQL
 * JETABLE migrée. Les âges sont posés avec l'horloge du serveur. Preuve : les données transformées ne sont jamais touchées.
 * Exécution : TEST_PG_ADMIN_URL=… sh tests/billing/pg/with-disposable-db.sh emailret npm run test:email-retention:pg
 */
import assert from "node:assert/strict"
import { after, before, describe, it } from "node:test"
import { PrismaClient } from "@prisma/client"
import { purgeExpiredAcquisitionEmails } from "@/lib/acquisition/acquisition-email-retention"
import { purgeExpiredBookingSnippets } from "@/lib/booking/booking-snippet-retention"

if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL requis (base PostgreSQL jetable migrée)")
const db = new PrismaClient()
const ago = (days: number) => `(now() AT TIME ZONE 'UTC') - interval '${days} days'`
const exec = (sql: string) => db.$executeRawUnsafe(sql)

/** Message + contenu + brouillon (facultatif) avec des coordonnées, reçu il y a `days` jours. */
async function request(id: string, company: string, days: number, opts: { draftStatus?: string; worksiteId?: string; messageStatus?: string } = {}) {
  await exec(`INSERT INTO acquisition_messages(id,"companyId",source,"externalMessageId","senderEmail","senderDomain",subject,"receivedAt",status,"rawMetadata","updatedAt")
    VALUES ('${id}','${company}','GMAIL','ext-${id}','client@x.test','x.test','Demande ${id}',${ago(days)},'${opts.messageStatus ?? "DRAFT_CREATED"}','{"snippet":"secret"}',now())`)
  await exec(`INSERT INTO acquisition_message_contents(id,"companyId","acquisitionMessageId","normalizedText","contentHash","fetchedAt","sanitizedAt","updatedAt")
    VALUES ('c-${id}','${company}','${id}','Bonjour, je suis Jean Dupont, 06 00 00 00 00','h','2020-01-01','2020-01-01',now())`)
  if (opts.draftStatus) {
    await exec(`INSERT INTO worksite_import_drafts(id,"companyId","acquisitionMessageId",status,"proposedClientName","proposedAddress","proposedContactName","proposedContactEmail","proposedContactPhone","proposedDescription","extractedData","createdWorksiteId","updatedAt")
      VALUES ('d-${id}','${company}','${id}','${opts.draftStatus}','Client','1 rue','Jean Dupont','jean@x.test','0600000000','Travaux','{"a":1}',${opts.worksiteId ? `'${opts.worksiteId}'` : "NULL"},now())`)
  }
}
async function state(id: string) {
  const content = await db.acquisitionMessageContent.count({ where: { acquisitionMessageId: id } })
  const m = await db.acquisitionMessage.findUniqueOrThrow({ where: { id }, select: { rawMetadata: true, subject: true, status: true } })
  const d = await db.worksiteImportDraft.findUnique({ where: { acquisitionMessageId: id }, select: { status: true, proposedContactName: true, proposedContactEmail: true, proposedDescription: true, extractedData: true, createdWorksiteId: true } })
  return { content, rawMetadata: m.rawMetadata, subject: m.subject, draft: d }
}

before(async () => {
  for (const [id, slug] of [["erA", "er-a"], ["erB", "er-b"]] as const) {
    await exec(`INSERT INTO companies(id,name,slug,"updatedAt") VALUES ('${id}','Société ${id}','${slug}',now())`)
  }
  await exec(`INSERT INTO users(id,email,password,"updatedAt") VALUES ('uEr','er@x.test','x',now())`)
  await exec(`INSERT INTO clients(id,name,"companyId","updatedAt") VALUES ('clEr','Client','erA',now())`)
  await exec(`INSERT INTO worksites(id,name,"clientId","companyId","createdById","updatedAt") VALUES ('wsEr','Chantier','clEr','erA','uEr',now()),('wsEr2','Chantier 2','clEr','erA','uEr',now())`)
  // Anciennes demandes (400 jours).
  await request("old-rejected", "erA", 400, { draftStatus: "REJECTED" })
  await request("old-failed-b", "erB", 500, { draftStatus: "FAILED" })
  await request("old-obsolete", "erA", 380, { draftStatus: "OBSOLETE" })
  await request("old-nodraft", "erA", 400, { messageStatus: "REJECTED" })
  // Anciennes mais protégées.
  await request("old-converted", "erA", 400, { draftStatus: "CONVERTED", worksiteId: "wsEr" })
  await request("old-linked-ws", "erA", 400, { draftStatus: "REJECTED", worksiteId: "wsEr2" }) // refusé mais relié à un chantier
  await request("old-approved", "erA", 400, { draftStatus: "APPROVED" })
  await request("old-review", "erA", 400, { draftStatus: "PENDING_REVIEW" })
  await request("old-pending", "erA", 400, { draftStatus: "PENDING_EXTRACTION" })
  await request("old-queued", "erA", 400, { messageStatus: "ELIGIBLE" })
  await request("old-opportunity", "erA", 400, { draftStatus: "REJECTED" })
  await exec(`INSERT INTO opportunities(id,"companyId",number,title,"prospectName","probabilityBp","consultationDraftId","createdById","updatedAt")
    VALUES ('opEr','erA','OPP-1','Opportunité','Prospect',1000,'d-old-opportunity','uEr',now())`)
  await request("old-document", "erA", 400, { draftStatus: "REJECTED" })
  await exec(`INSERT INTO acquisition_attachments(id,"companyId","acquisitionMessageId","attachmentKey",filename,"mimeType","sizeBytes","updatedAt")
    VALUES ('atEr','erA','old-document','ord:0','plan.pdf','application/pdf',10,now())`)
  await exec(`INSERT INTO documents(id,"worksiteId",name,"sourceAcquisitionAttachmentId") VALUES ('docEr','wsEr','plan.pdf','atEr')`)
  // Récente (300 jours), refusée : gardée.
  await request("young-rejected", "erA", 300, { draftStatus: "REJECTED" })
})
after(async () => { await db.$disconnect() })

describe("demandes clients reçues par e-mail : 12 mois si non transformées", () => {
  it("efface le corps, les métadonnées brutes et les coordonnées des anciennes demandes non transformées, toutes sociétés", async () => {
    const r = await purgeExpiredAcquisitionEmails(db)
    assert.deepEqual(r, { contentsDeleted: 4, messagesCleared: 4, draftsCleared: 3 })
    for (const id of ["old-rejected", "old-failed-b", "old-obsolete", "old-nodraft"]) {
      const s = await state(id)
      assert.equal(s.content, 0, id); assert.equal(s.rawMetadata, null, id)
      assert.equal(s.subject, `Demande ${id}`, "le message reste (anti-doublon)")
      if (s.draft) {
        assert.deepEqual({ ...s.draft, status: undefined }, { status: undefined, proposedContactName: null, proposedContactEmail: null, proposedDescription: null, extractedData: null, createdWorksiteId: null }, id)
        assert.notEqual(s.draft.status, null, "le brouillon et son statut restent")
      }
    }
  })
  it("ne touche jamais une demande transformée, en cours, reliée à une opportunité ou à un document, ni une demande récente", async () => {
    for (const id of ["old-converted", "old-linked-ws", "old-approved", "old-review", "old-pending", "old-queued", "old-opportunity", "old-document", "young-rejected"]) {
      const s = await state(id)
      assert.equal(s.content, 1, id); assert.deepEqual(s.rawMetadata, { snippet: "secret" }, id)
      if (s.draft) assert.equal(s.draft.proposedContactName, "Jean Dupont", id)
    }
    assert.equal(await db.worksite.count({ where: { id: "wsEr" } }), 1)
    assert.equal(await db.document.count({ where: { id: "docEr" } }), 1)
    assert.equal((await db.acquisitionAttachment.findUniqueOrThrow({ where: { id: "atEr" } })).filename, "plan.pdf")
  })
  it("idempotent : un second passage n'efface plus rien", async () => {
    assert.deepEqual(await purgeExpiredAcquisitionEmails(db), { contentsDeleted: 0, messagesCleared: 0, draftsCleared: 0 })
  })
})

describe("extraits d'e-mails Booking : 12 mois après la fin du séjour", () => {
  const pending = (id: string, status: string, endDaysAgo: number | null, createdDaysAgo = 10) =>
    exec(`INSERT INTO pending_accommodations(id,"companyId","idempotencyKey","sourceKind",status,"endDate","rawEmailSnippet","createdAt","updatedAt")
      VALUES ('${id}','erA','gmail:${id}','GMAIL','${status}',${endDaysAgo === null ? "NULL" : `(${ago(endDaysAgo)})::date`},'Réservation de Jean Dupont',${ago(createdDaysAgo)},now())`)
  it("efface l'extrait des réservations traitées anciennes ; garde les récentes, les PENDING et le reste de la ligne", async () => {
    await pending("pa-old-confirmed", "CONFIRMED", 400)
    await pending("pa-old-dismissed", "DISMISSED", 370)
    await pending("pa-nodate-old", "DISMISSED", null, 400)
    await pending("pa-nodate-young", "DISMISSED", null, 100)
    await pending("pa-young", "CONFIRMED", 300, 500)
    await pending("pa-old-pending", "PENDING", 400)
    assert.deepEqual(await purgeExpiredBookingSnippets(db), { snippetsCleared: 3 })
    const rows = await db.pendingAccommodation.findMany({ select: { id: true, rawEmailSnippet: true, status: true }, orderBy: { id: "asc" } })
    const cleared = rows.filter((r) => r.rawEmailSnippet === null).map((r) => r.id).sort()
    assert.deepEqual(cleared, ["pa-nodate-old", "pa-old-confirmed", "pa-old-dismissed"])
    assert.equal(rows.length, 6, "aucune ligne supprimée")
    assert.deepEqual(await purgeExpiredBookingSnippets(db), { snippetsCleared: 0 })
  })
})
