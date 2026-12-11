/**
 * Heures RH, lot 16 sur une base PostgreSQL JETABLE, jeu SYNTHÉTIQUE : l'auteur modifie ou supprime son message de la
 * messagerie interne pendant 15 minutes ; les autres participants voient le changement à la relève ; bornes en base.
 * Exécution : TEST_PG_ADMIN_URL=postgresql://postgres@127.0.0.1:5432/postgres \
 *   sh tests/billing/pg/with-disposable-db.sh hr_lot16 npm run test:hr-lot16:pg
 */
import assert from "node:assert/strict"
import { after, before, describe, it } from "node:test"
import { PrismaClient } from "@prisma/client"
import { CHAT_ERRORS, DELETED_LABEL } from "@/lib/hr-hours/staff-chat.core"
import * as chat from "@/lib/hr-hours/staff-chat.service"

const db = new PrismaClient()
const me = (n: string, companyId = "coA") => ({ companyId, userId: `u${n}`, employeeId: `e${n}` })
const ANA = me("A"), LEO = me("A2"), ZOE = me("A3"), BOB = me("B", "coB")
const t = (iso: string) => new Date(iso)
const ok = <T>(r: { ok: true; value: T } | { ok: false; error: string }): T => { assert.ok(r.ok, r.ok ? "" : r.error); return (r as { ok: true; value: T }).value }
const refused = (r: { ok: boolean; error?: string }, error: string) => assert.deepEqual(r, { ok: false, error })
const rejects = (p: Promise<unknown>, pattern: RegExp) => assert.rejects(p, (e: Error) => pattern.test(e.message))
const row = (id: string) => db.staffMessage.findUniqueOrThrow({ where: { id }, select: { body: true, editedAt: true, deletedAt: true, createdAt: true } })
let direct = "", otherCo = "", m1 = "", m2 = "", m3 = "", mBob = ""

before(async () => {
  for (const sqlText of [
    `INSERT INTO companies(id,name,slug,"updatedAt") VALUES ('coA','A','a',now()),('coB','B','b',now())`,
    `INSERT INTO users(id,email,password,"updatedAt") VALUES ('uA','a@x.test','x',now()),('uA2','a2@x.test','x',now()),('uA3','a3@x.test','x',now()),('uB','b@x.test','x',now()),('uB2','b2@x.test','x',now())`,
    `INSERT INTO employees(id,"userId","companyId","firstName","lastName",role,active,"updatedAt") VALUES
      ('eA','uA','coA','Ana','Martin','ADMIN',true,now()),('eA2','uA2','coA','Léo','Petit','EMPLOYEE',true,now()),('eA3','uA3','coA','Zoé','Roux','EMPLOYEE',true,now()),
      ('eB','uB','coB','Bob','Durand','ADMIN',true,now()),('eB2','uB2','coB','Lou','Brun','EMPLOYEE',true,now())`,
  ]) await db.$executeRawUnsafe(sqlText)
  direct = ok(await chat.openDirect(db, ANA, "eA2"))
  otherCo = ok(await chat.openDirect(db, BOB, "eB2"))
  m1 = ok(await chat.postMessage(db, ANA, direct, "Rendez-vous à 8 h", t("2026-12-09T09:00:00Z")))
  m2 = ok(await chat.postMessage(db, LEO, direct, "D'accord", t("2026-12-09T09:01:00Z")))
  m3 = ok(await chat.postMessage(db, ANA, direct, "Envoyé par erreur", t("2026-12-09T09:02:00Z")))
  mBob = ok(await chat.postMessage(db, BOB, otherCo, "Autre société", t("2026-12-09T09:00:00Z")))
})
after(async () => { await db.$disconnect() })

describe("modifier son message", () => {
  it("l'auteur corrige son texte dans les 15 minutes : le fil montre le nouveau texte et « modifié »", async () => {
    ok(await chat.editMessage(db, ANA, direct, m1, "  Rendez-vous à 8 h 30  ", t("2026-12-09T09:05:00Z")))
    const r = await row(m1)
    assert.deepEqual([r.body, r.editedAt?.toISOString(), r.deletedAt, r.createdAt.toISOString()], ["Rendez-vous à 8 h 30", "2026-12-09T09:05:00.000Z", null, "2026-12-09T09:00:00.000Z"])
    const view = await chat.openThread(db, LEO, direct, t("2026-12-09T09:06:00Z"))
    assert.deepEqual(view?.messages.map((m) => [m.body, m.edited, m.deleted, m.changeableUntil]), [["Rendez-vous à 8 h 30", true, false, null], ["D'accord", false, false, "2026-12-09T09:16:00.000Z"], ["Envoyé par erreur", false, false, null]])
  })
  it("même texte : rien n'est marqué ; texte vide ou trop long : refusé", async () => {
    ok(await chat.editMessage(db, LEO, direct, m2, "D'accord", t("2026-12-09T09:06:00Z")))
    assert.equal((await row(m2)).editedAt, null)
    refused(await chat.editMessage(db, LEO, direct, m2, "   ", t("2026-12-09T09:06:00Z")), CHAT_ERRORS.body)
    refused(await chat.editMessage(db, LEO, direct, m2, "x".repeat(2001), t("2026-12-09T09:06:00Z")), CHAT_ERRORS.body)
  })
  it("un autre participant, un non-participant, une autre société : refusés ; rien ne change", async () => {
    refused(await chat.editMessage(db, LEO, direct, m1, "Piraté", t("2026-12-09T09:06:00Z")), CHAT_ERRORS.notYours)
    refused(await chat.deleteMessage(db, LEO, direct, m1, t("2026-12-09T09:06:00Z")), CHAT_ERRORS.notYours)
    for (const other of [ZOE, BOB]) {
      refused(await chat.editMessage(db, other, direct, m1, "Piraté", t("2026-12-09T09:06:00Z")), CHAT_ERRORS.conversation)
      refused(await chat.deleteMessage(db, other, direct, m1, t("2026-12-09T09:06:00Z")), CHAT_ERRORS.conversation)
    }
    // Message d'une autre conversation ou d'une autre société visé depuis sa propre conversation : introuvable.
    refused(await chat.editMessage(db, ANA, direct, mBob, "Piraté", t("2026-12-09T09:06:00Z")), CHAT_ERRORS.message)
    refused(await chat.deleteMessage(db, ANA, direct, "inconnu", t("2026-12-09T09:06:00Z")), CHAT_ERRORS.message)
    assert.equal((await row(m1)).body, "Rendez-vous à 8 h 30")
    assert.equal((await row(mBob)).body, "Autre société")
  })
  it("après 15 minutes : ni modification ni suppression", async () => {
    ok(await chat.editMessage(db, ANA, direct, m1, "Rendez-vous à 8 h 45", t("2026-12-09T09:15:00.000Z")))
    refused(await chat.editMessage(db, ANA, direct, m1, "Trop tard", t("2026-12-09T09:15:00.001Z")), CHAT_ERRORS.tooLate)
    refused(await chat.deleteMessage(db, ANA, direct, m1, t("2026-12-09T10:00:00Z")), CHAT_ERRORS.tooLate)
    assert.equal((await row(m1)).body, "Rendez-vous à 8 h 45")
  })
})

describe("supprimer son message", () => {
  it("le texte est effacé de la base ; le fil garde la place, sans texte ; l'aperçu de la liste dit « Message supprimé »", async () => {
    ok(await chat.deleteMessage(db, ANA, direct, m3, t("2026-12-09T09:10:00Z")))
    const r = await row(m3)
    assert.deepEqual([r.body, r.editedAt, r.deletedAt?.toISOString()], ["", null, "2026-12-09T09:10:00.000Z"])
    for (const who of [ANA, LEO]) {
      const view = await chat.openThread(db, who, direct, t("2026-12-09T09:11:00Z"))
      assert.deepEqual(view?.messages.map((m) => [m.body, m.deleted, m.edited, m.changeableUntil]).at(-1), ["", true, false, null])
    }
    assert.equal((await chat.listConversations(db, LEO)).find((c) => c.id === direct)?.lastPreview, DELETED_LABEL)
    assert.equal((await db.staffMessage.count({ where: { conversationId: direct } })), 3, "aucune ligne retirée")
  })
  it("déjà supprimé : ni seconde suppression ni modification", async () => {
    refused(await chat.deleteMessage(db, ANA, direct, m3, t("2026-12-09T09:11:00Z")), CHAT_ERRORS.alreadyDeleted)
    refused(await chat.editMessage(db, ANA, direct, m3, "Je reviens", t("2026-12-09T09:11:00Z")), CHAT_ERRORS.alreadyDeleted)
    assert.equal((await row(m3)).body, "")
  })
})

describe("relève des changements", () => {
  it("un participant reçoit les messages modifiés ou supprimés depuis sa dernière relève, sans le texte supprimé", async () => {
    const changed = await chat.changedSince(db, LEO, direct, t("2026-12-09T09:02:00Z"))
    assert.deepEqual(changed?.map((m) => [m.id, m.body, m.edited, m.deleted, m.mine]), [[m1, "Rendez-vous à 8 h 45", true, false, false], [m3, "", false, true, false]])
    assert.deepEqual((await chat.changedSince(db, LEO, direct, t("2026-12-09T09:12:00Z")))?.map((m) => m.id), [m1], "seule la modification de 9 h 15 est plus récente")
    assert.deepEqual(await chat.changedSince(db, LEO, direct, t("2026-12-09T09:15:00Z")), [])
  })
  it("non-participant ou autre société : rien, pas même une liste vide", async () => {
    assert.equal(await chat.changedSince(db, ZOE, direct, t("2026-01-01T00:00:00Z")), null)
    assert.equal(await chat.changedSince(db, BOB, direct, t("2026-01-01T00:00:00Z")), null)
    assert.deepEqual(await chat.changedSince(db, BOB, otherCo, t("2026-01-01T00:00:00Z")), [])
  })
  it("les nouveaux messages continuent d'arriver par la relève habituelle, avec les nouveaux champs", async () => {
    const fresh = await chat.pollThread(db, LEO, direct, t("2026-12-09T09:01:00Z"), t("2026-12-09T09:20:00Z"))
    assert.deepEqual(fresh?.map((m) => [m.id, m.deleted, m.body]), [[m3, true, ""]])
  })
})

describe("garanties en base", () => {
  const set = (id: string, sqlSet: string) => db.$executeRawUnsafe(`UPDATE staff_messages SET ${sqlSet} WHERE id = '${id}'`)
  it("un message vivant ne peut pas être vidé ; un message supprimé ne peut pas garder de texte", async () => {
    await rejects(set(m2, `body = ''`), /staff_messages_body_bound/)
    await rejects(set(m2, `"deletedAt" = now() + interval '1 day'`), /staff_messages_body_bound/)
    await rejects(set(m3, `body = 'revenu'`), /staff_messages_body_bound/)
    await rejects(set(m2, `body = repeat('x', 2001)`), /staff_messages_body_bound/)
  })
  it("un changement ne précède pas l'envoi ; supprimé et « modifié » ne vont pas ensemble", async () => {
    await rejects(set(m2, `"editedAt" = "createdAt" - interval '1 second'`), /staff_messages_change_after_creation/)
    await rejects(set(m3, `"deletedAt" = "createdAt" - interval '1 second'`), /staff_messages_change_after_creation/)
    await rejects(set(m3, `"editedAt" = "createdAt"`), /staff_messages_deleted_not_edited/)
  })
})
