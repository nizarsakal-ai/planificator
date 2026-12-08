/**
 * Heures RH, lot 6 : messagerie interne et relevés de pointeuse sur une base PostgreSQL JETABLE, jeu SYNTHÉTIQUE.
 * Conversations à deux et de groupe, non-lus, notification du premier message non lu, isolation entre sociétés ;
 * numéros de badge, aperçu sans écriture, import rejouable, sens déduit, journée validée, bornes garanties en base.
 * Exécution : TEST_PG_ADMIN_URL=postgresql://postgres@127.0.0.1:5432/postgres \
 *   sh tests/billing/pg/with-disposable-db.sh hr_lot6 npm run test:hr-lot6:pg
 */
import assert from "node:assert/strict"
import { after, before, describe, it } from "node:test"
import { PrismaClient } from "@prisma/client"
import { CHAT_ERRORS, MAX_MESSAGES_PER_MINUTE } from "@/lib/hr-hours/staff-chat.core"
import * as chat from "@/lib/hr-hours/staff-chat.service"
import { BADGE_ERRORS, parseDeviceText } from "@/lib/hr-hours/badge-reader.core"
import * as badges from "@/lib/hr-hours/badge-reader.service"
import { punchFromPhone, validateAttendance, voidPunch } from "@/lib/hr-hours/attendance.service"
import { parseDay } from "@/lib/hr-hours/hr-hours.core"

const db = new PrismaClient()
const A = { companyId: "coA", userId: "uA" }
const B = { companyId: "coB", userId: "uB" }
const me = (n: string, companyId = "coA") => ({ companyId, userId: `u${n}`, employeeId: `e${n}` })
const ANA = me("A"), LEO = me("A2"), ZOE = me("A3"), BOB = me("B", "coB")
const t = (iso: string) => new Date(iso)
const NOW = t("2026-12-08T09:00:00Z") // mardi ; Europe/Paris = UTC+1
const ok = <T>(r: { ok: true; value: T } | { ok: false; error: string }): T => { assert.ok(r.ok, r.ok ? "" : r.error); return (r as { ok: true; value: T }).value }
const refused = (r: { ok: boolean; error?: string }, error: string) => assert.deepEqual(r, { ok: false, error })
const rejects = (p: Promise<unknown>, pattern: RegExp) => assert.rejects(p, (e: Error) => pattern.test(e.message))
const day = (d: string) => parseDay(d) as Date
const rowsOf = (text: string) => ok(parseDeviceText(text)).rows
const notifications = (userId: string) => db.notification.findMany({ where: { userId, type: "STAFF_MESSAGE" }, orderBy: { createdAt: "asc" } })
let direct = "", group = ""

before(async () => {
  for (const sqlText of [
    `INSERT INTO companies(id,name,slug,"updatedAt") VALUES ('coA','A','a',now()),('coB','B','b',now())`,
    `INSERT INTO users(id,email,password,"updatedAt") VALUES ('uA','a@x.test','x',now()),('uA2','a2@x.test','x',now()),('uA3','a3@x.test','x',now()),('uA4','a4@x.test','x',now()),('uA5','a5@x.test','x',now()),('uA6','a6@x.test','x',now()),('uB','b@x.test','x',now()),('uB2','b2@x.test','x',now())`,
    `UPDATE users SET active = false WHERE id = 'uA5'`,
    // Max (eA4) : fiche désactivée. Ida (eA5) : compte désactivé. Eva (eA6) : sert au test du débit.
    `INSERT INTO employees(id,"userId","companyId","firstName","lastName",role,active,"updatedAt") VALUES
      ('eA','uA','coA','Ana','Martin','ADMIN',true,now()),('eA2','uA2','coA','Léo','Petit','EMPLOYEE',true,now()),('eA3','uA3','coA','Zoé','Roux','EMPLOYEE',true,now()),
      ('eA4','uA4','coA','Max','Noir','EMPLOYEE',false,now()),('eA5','uA5','coA','Ida','Blanc','EMPLOYEE',true,now()),('eA6','uA6','coA','Eva','Gris','EMPLOYEE',true,now()),
      ('eB','uB','coB','Bob','Durand','ADMIN',true,now()),('eB2','uB2','coB','Lou','Brun','EMPLOYEE',true,now())`,
  ]) await db.$executeRawUnsafe(sqlText)
})
after(async () => { await db.$disconnect() })

describe("messagerie : conversations à deux", () => {
  it("annuaire : collègues joignables de MA société, sans moi, sans fiche ni compte désactivé", async () => {
    assert.deepEqual((await chat.chatDirectory(db, ANA)).map((c) => c.id), ["eA6", "eA2", "eA3"])
    assert.deepEqual((await chat.chatDirectory(db, BOB)).map((c) => c.name), ["Lou Brun"])
  })
  it("une seule conversation par paire, dans les deux sens et même en simultané", async () => {
    direct = ok(await chat.openDirect(db, ANA, "eA2"))
    assert.equal(ok(await chat.openDirect(db, LEO, "eA")), direct)
    const both = await Promise.all([chat.openDirect(db, ANA, "eA3"), chat.openDirect(db, ZOE, "eA")])
    assert.equal(ok(both[0]), ok(both[1]))
    assert.equal(await db.staffConversation.count({ where: { companyId: "coA" } }), 2)
    const c = await db.staffConversation.findUniqueOrThrow({ where: { id: direct }, include: { participants: true } })
    assert.deepEqual([c.companyId, c.directKey, c.title, c.createdById], ["coA", "eA:eA2", null, "uA"])
    assert.deepEqual(c.participants.map((p) => `${p.companyId}:${p.employeeId}`).sort(), ["coA:eA", "coA:eA2"])
  })
  it("refusé : soi-même, fiche ou compte désactivé, autre société, inconnu", async () => {
    refused(await chat.openDirect(db, ANA, "eA"), CHAT_ERRORS.self)
    for (const id of ["eA4", "eA5", "eB", "nope", ""]) refused(await chat.openDirect(db, ANA, id), id === "" ? CHAT_ERRORS.self : CHAT_ERRORS.recipient)
  })
})

describe("messagerie : messages, non-lus et notifications", () => {
  it("message enregistré ; le destinataire est prévenu une fois, sans le texte du message", async () => {
    const id = ok(await chat.postMessage(db, ANA, direct, "  Bonjour Léo,\r\ntu peux venir à 8 h ?  ", t("2026-12-08T09:00:00Z")))
    const m = await db.staffMessage.findUniqueOrThrow({ where: { id } })
    assert.deepEqual([m.companyId, m.conversationId, m.authorId, m.body], ["coA", direct, "eA", "Bonjour Léo,\ntu peux venir à 8 h ?"])
    ok(await chat.postMessage(db, ANA, direct, "Deuxième message", t("2026-12-08T09:01:00Z")))
    const sent = await notifications("uA2")
    assert.equal(sent.length, 1, "pas une notification par message")
    assert.deepEqual([sent[0].companyId, sent[0].title, sent[0].message, sent[0].link], ["coA", "Nouveau message", "Ana Martin vous a écrit dans la messagerie.", `/messagerie/${direct}`])
    assert.equal((await notifications("uA")).length, 0, "l'auteur n'est pas prévenu")
  })
  it("liste : aperçu, auteur du dernier message et nombre de non-lus, pour chacun", async () => {
    const leo = (await chat.listConversations(db, LEO)).find((c) => c.id === direct)
    assert.deepEqual([leo?.label, leo?.group, leo?.lastPreview, leo?.lastMine, leo?.unread], ["Ana Martin", false, "Deuxième message", false, 2])
    const ana = (await chat.listConversations(db, ANA)).find((c) => c.id === direct)
    assert.deepEqual([ana?.label, ana?.lastMine, ana?.unread], ["Léo Petit", true, 0])
    assert.equal(await chat.unreadConversations(db, LEO), 1)
  })
  it("ouvrir la conversation la marque lue ; la réponse prévient l'autre ; après lecture, un nouveau message prévient de nouveau", async () => {
    const view = await chat.openThread(db, LEO, direct, t("2026-12-08T09:05:00Z"))
    assert.deepEqual(view?.messages.map((m) => [m.author, m.mine, m.body]), [["Ana Martin", false, "Bonjour Léo,\ntu peux venir à 8 h ?"], ["Ana Martin", false, "Deuxième message"]])
    assert.equal(await chat.unreadConversations(db, LEO), 0)
    ok(await chat.postMessage(db, LEO, direct, "Oui", t("2026-12-08T09:06:00Z")))
    assert.equal((await notifications("uA")).length, 1)
    ok(await chat.postMessage(db, ANA, direct, "Merci", t("2026-12-08T09:07:00Z")))
    assert.equal((await notifications("uA2")).length, 2, "Léo avait tout lu : il est prévenu de nouveau")
  })
  it("relève : seulement les messages après le repère ; lecture notée", async () => {
    const fresh = await chat.pollThread(db, LEO, direct, t("2026-12-08T09:06:00Z"), t("2026-12-08T09:08:00Z"))
    assert.deepEqual(fresh?.map((m) => [m.body, m.mine, m.at]), [["Merci", false, "2026-12-08T09:07:00.000Z"]])
    assert.equal(await chat.unreadConversations(db, LEO), 0)
    assert.deepEqual(await chat.pollThread(db, LEO, direct, t("2026-12-08T09:07:00Z"), t("2026-12-08T09:09:00Z")), [])
  })
  it("qui ne participe pas ne lit rien et n'écrit rien : collègue tiers, autre société", async () => {
    for (const other of [ZOE, BOB]) {
      assert.equal(await chat.openThread(db, other, direct, NOW), null)
      assert.equal(await chat.pollThread(db, other, direct, t("2026-01-01T00:00:00Z"), NOW), null)
      refused(await chat.postMessage(db, other, direct, "intrus", NOW), CHAT_ERRORS.conversation)
    }
    assert.equal((await chat.listConversations(db, BOB)).length, 0)
    assert.equal(await db.staffMessage.count({ where: { conversationId: direct } }), 4)
  })
  it("message vide ou trop long refusé ; fiche désactivée entre-temps : plus d'envoi", async () => {
    refused(await chat.postMessage(db, ANA, direct, "  ", NOW), CHAT_ERRORS.body)
    refused(await chat.postMessage(db, ANA, direct, "x".repeat(2001), NOW), CHAT_ERRORS.body)
    await db.employee.update({ where: { id: "eA2" }, data: { active: false } })
    refused(await chat.postMessage(db, LEO, direct, "encore là ?", NOW), CHAT_ERRORS.profile)
    const before = (await notifications("uA2")).length
    ok(await chat.postMessage(db, ANA, direct, "Tu es là ?", t("2026-12-08T09:20:00Z")))
    assert.equal((await notifications("uA2")).length, before, "une fiche désactivée n'est plus prévenue")
    await db.employee.update({ where: { id: "eA2" }, data: { active: true } })
  })
  it("garde-fou : pas plus de 20 messages par minute et par personne", async () => {
    const c = ok(await chat.openDirect(db, me("A6"), "eA"))
    for (let i = 0; i < MAX_MESSAGES_PER_MINUTE; i++) ok(await chat.postMessage(db, me("A6"), c, `m${i}`, t(`2026-12-08T10:00:${String(i).padStart(2, "0")}Z`)))
    refused(await chat.postMessage(db, me("A6"), c, "de trop", t("2026-12-08T10:00:30Z")), CHAT_ERRORS.tooFast)
    ok(await chat.postMessage(db, me("A6"), c, "plus tard", t("2026-12-08T10:02:00Z")))
    assert.equal((await db.notification.count({ where: { userId: "uA", type: "STAFF_MESSAGE", link: `/messagerie/${c}` } })), 1)
  })
})

describe("messagerie : groupes", () => {
  it("groupe créé avec son auteur, tracé sans nom ; membres d'une autre société ou désactivés refusés", async () => {
    refused(await chat.createGroup(db, ANA, "Atelier", ["eA2", "eB"]), CHAT_ERRORS.recipient)
    refused(await chat.createGroup(db, ANA, "Atelier", ["eA2", "eA4"]), CHAT_ERRORS.recipient)
    refused(await chat.createGroup(db, ANA, " ", ["eA2"]), CHAT_ERRORS.title)
    refused(await chat.createGroup(db, ANA, "Atelier", ["eA"]), CHAT_ERRORS.members)
    group = ok(await chat.createGroup(db, ANA, "  Équipe   du matin ", ["eA2", "eA3", "eA2"]))
    const c = await db.staffConversation.findUniqueOrThrow({ where: { id: group }, include: { participants: true } })
    assert.deepEqual([c.title, c.directKey, c.participants.map((p) => p.employeeId).sort()], ["Équipe du matin", null, ["eA", "eA2", "eA3"]])
    const log = await db.historyLog.findMany({ where: { entityType: "StaffConversation" }, select: { companyId: true, actorId: true, entityId: true, detail: true } })
    assert.deepEqual(log, [{ companyId: "coA", actorId: "uA", entityId: group, detail: "Groupe de discussion créé (3 participants)" }])
  })
  it("un message de groupe prévient chaque autre membre ; chacun voit le nom de l'auteur", async () => {
    const before = [(await notifications("uA2")).length, (await notifications("uA3")).length]
    ok(await chat.postMessage(db, ANA, group, "Réunion à 7 h 30", t("2026-12-08T11:00:00Z")))
    assert.deepEqual([(await notifications("uA2")).length, (await notifications("uA3")).length], [before[0] + 1, before[1] + 1])
    const zoe = (await chat.listConversations(db, ZOE)).find((c) => c.id === group)
    assert.deepEqual([zoe?.label, zoe?.group, zoe?.unread, zoe?.lastPreview], ["Équipe du matin", true, 1, "Réunion à 7 h 30"])
    const view = await chat.openThread(db, ZOE, group, t("2026-12-08T11:05:00Z"))
    assert.deepEqual([view?.members.sort(), view?.messages.map((m) => m.author)], [["Ana Martin", "Léo Petit"], ["Ana Martin"]])
    assert.equal(await chat.openThread(db, me("A6"), group, NOW), null)
  })
  it("le texte des messages n'est copié ni dans le journal ni dans les notifications", async () => {
    const texts = [...(await db.historyLog.findMany({ select: { detail: true } })).map((l) => l.detail ?? ""), ...(await db.notification.findMany({ select: { message: true, title: true } })).map((n) => `${n.title} ${n.message}`)].join("\n")
    assert.doesNotMatch(texts, /Réunion|Bonjour Léo|Deuxième|Merci/)
  })
})

describe("messagerie : bornes garanties en base", () => {
  const conv = (id: string, title: string | null, key: string | null) => db.$executeRawUnsafe(`INSERT INTO staff_conversations(id,"companyId",title,"directKey","createdById") VALUES ($1,'coA',$2,$3,'uA')`, id, title, key)
  it("une conversation est à deux OU de groupe ; une seule par paire et par société", async () => {
    await rejects(conv("x1", null, null), /staff_conversations_kind/)
    await rejects(conv("x2", "Titre", "eA:eA2"), /staff_conversations_kind|23505/)
    await rejects(conv("x3", null, "eA:eA2"), /23505|Unique/i)
    await rejects(conv("x4", "x".repeat(81), null), /staff_conversations_title_bound/)
  })
  it("message vide ou trop long refusé ; participant ou auteur d'une autre société refusé", async () => {
    const msg = (id: string, author: string, company: string, body: string) => db.$executeRawUnsafe(`INSERT INTO staff_messages(id,"companyId","conversationId","authorId",body) VALUES ($1,$2,$3,$4,$5)`, id, company, direct, author, body)
    await rejects(msg("m1", "eA", "coA", ""), /staff_messages_body_bound/)
    await rejects(msg("m2", "eA", "coA", "x".repeat(2001)), /staff_messages_body_bound/)
    await rejects(msg("m3", "eB", "coA", "bonjour"), /staff_messages_authorId_companyId_fkey/)
    await rejects(msg("m4", "eB", "coB", "bonjour"), /staff_messages_conversationId_companyId_fkey/)
    await rejects(db.$executeRawUnsafe(`INSERT INTO staff_participants(id,"companyId","conversationId","employeeId") VALUES ('p1','coB',$1,'eB')`, direct), /staff_participants_conversationId_companyId_fkey/)
    await rejects(db.$executeRawUnsafe(`INSERT INTO staff_participants(id,"companyId","conversationId","employeeId") VALUES ('p2','coA',$1,'eA')`, direct), /23505|Unique/i)
  })
})

// ───────────────────────────── relevés de pointeuse ─────────────────────────────

const events = (employeeId: string) => db.timeclockEvent.findMany({ where: { employeeId }, orderBy: [{ at: "asc" }], select: { at: true, day: true, direction: true, source: true, deviceKey: true, createdById: true, voidedAt: true } })
// Lundi 7 décembre : Léo (badge 12) 07:58–12:01 puis 13:00–17:05 ; Zoé (badge 7) de nuit, 21:00 → mardi 05:00.
const FILE = ["       12\t2026-12-07 07:58:10\t1\t0\t1\t0", "       12\t2026-12-07 12:01:00\t1\t0\t1\t0", "       12\t2026-12-07 13:00:00\t1\t0\t1\t0", "       12\t2026-12-07 17:05:00\t1\t0\t1\t0", "        7\t2026-12-07 21:00:00\t1\t0\t1\t0", "        7\t2026-12-08 05:00:00\t1\t0\t1\t0"].join("\r\n")

describe("pointeuses : numéros de badge", () => {
  it("numéro normalisé et tracé sans le numéro ; un numéro par salarié, un salarié par numéro", async () => {
    assert.equal(ok(await badges.setBadge(db, A, "eA2", " 0012 ")), "12")
    assert.equal(ok(await badges.setBadge(db, A, "eA3", "7")), "7")
    refused(await badges.setBadge(db, A, "eA", "12"), BADGE_ERRORS.taken)
    refused(await badges.setBadge(db, A, "eA", "1 2"), BADGE_ERRORS.code)
    for (const id of ["eA4", "eB", "nope"]) refused(await badges.setBadge(db, A, id, "99"), BADGE_ERRORS.employee)
    assert.equal(ok(await badges.setBadge(db, A, "eA", "3")), "3")
    assert.equal(ok(await badges.setBadge(db, A, "eA", "4")), "4", "remplacement")
    assert.equal(ok(await badges.setBadge(db, B, "eB", "12")), "12", "une autre société peut avoir le même numéro")
    assert.deepEqual((await badges.listBadges(db, "coA")).map((e) => `${e.firstName}:${e.badgeCode}`), ["Ida:null", "Eva:null", "Ana:4", "Léo:12", "Zoé:7"])
    const log = await db.historyLog.findMany({ where: { entityType: "EmployeeDeviceBadge" }, select: { detail: true } })
    assert.deepEqual([...new Set(log.map((l) => l.detail))], ["Numéro de badge de pointeuse enregistré"])
  })
  it("retrait : seulement dans sa société", async () => {
    refused(await badges.clearBadge(db, B, "eA"), BADGE_ERRORS.none)
    ok(await badges.clearBadge(db, A, "eA"))
    refused(await badges.clearBadge(db, A, "eA"), BADGE_ERRORS.none)
  })
  it("base : numéro mal formé refusé ; salarié d'une autre société refusé", async () => {
    await rejects(db.$executeRawUnsafe(`INSERT INTO employee_device_badges("employeeId","companyId","badgeCode","updatedById","updatedAt") VALUES ('eA6','coA','1 2','uA',now())`), /employee_device_badges_code_shape/)
    await rejects(db.$executeRawUnsafe(`INSERT INTO employee_device_badges("employeeId","companyId","badgeCode","updatedById","updatedAt") VALUES ('eA6','coB','55','uA',now())`), /employee_device_badges_employeeId_companyId_fkey/)
  })
})

describe("pointeuses : import d'un relevé", () => {
  it("l'aperçu annonce le résultat et n'écrit rien", async () => {
    const report = await badges.processDeviceRows(db, A, rowsOf(FILE), NOW, { dryRun: true })
    assert.deepEqual(report.counts, { NEW: 6, DUPLICATE: 0, DOUBLE: 0, VALIDATED: 0, FUTURE: 0, TOO_OLD: 0, UNKNOWN_BADGE: 0 })
    assert.deepEqual(report.lines.map((l) => `${l.employee}|${l.time}|${l.direction}|${l.workDay}`), ["Petit Léo|07:58:10|IN|2026-12-07", "Petit Léo|12:01|OUT|2026-12-07", "Petit Léo|13:00|IN|2026-12-07", "Petit Léo|17:05|OUT|2026-12-07", "Roux Zoé|21:00|IN|2026-12-07", "Roux Zoé|05:00|OUT|2026-12-07"])
    assert.equal(await db.timeclockEvent.count(), 0)
    assert.equal(await db.timeclock.count(), 0)
    assert.equal(await db.historyLog.count({ where: { entityType: "TimeclockEvent" } }), 0)
  })
  it("import : heure de l'appareil lue dans le fuseau de la société, sens déduit, résumé du jour mis à jour, tracé", async () => {
    const report = await badges.processDeviceRows(db, A, rowsOf(FILE), NOW, { dryRun: false })
    assert.equal(report.counts.NEW, 6)
    assert.deepEqual((await events("eA2")).map((e) => [e.at.toISOString(), e.day.toISOString().slice(0, 10), e.direction, e.source, e.deviceKey, e.createdById]), [
      ["2026-12-07T06:58:10.000Z", "2026-12-07", "IN", "DEVICE", "12@2026-12-07T06:58:10Z", "uA"],
      ["2026-12-07T11:01:00.000Z", "2026-12-07", "OUT", "DEVICE", "12@2026-12-07T11:01:00Z", "uA"],
      ["2026-12-07T12:00:00.000Z", "2026-12-07", "IN", "DEVICE", "12@2026-12-07T12:00:00Z", "uA"],
      ["2026-12-07T16:05:00.000Z", "2026-12-07", "OUT", "DEVICE", "12@2026-12-07T16:05:00Z", "uA"],
    ])
    assert.deepEqual((await events("eA3")).map((e) => [e.day.toISOString().slice(0, 10), e.direction]), [["2026-12-07", "IN"], ["2026-12-07", "OUT"]], "le départ de nuit garde le jour de l'arrivée")
    const leo = await db.timeclock.findUniqueOrThrow({ where: { employeeId_date: { employeeId: "eA2", date: day("2026-12-07") } } })
    assert.deepEqual([leo.companyId, leo.checkInAt?.toISOString(), leo.checkOutAt?.toISOString()], ["coA", "2026-12-07T06:58:10.000Z", "2026-12-07T16:05:00.000Z"])
    const log = await db.historyLog.findMany({ where: { companyId: "coA", entityType: "TimeclockEvent" }, orderBy: { detail: "asc" }, select: { actorId: true, detail: true } })
    assert.deepEqual(log, [{ actorId: "uA", detail: "Relevé de pointeuse importé pour Léo Petit : 4 badgeages" }, { actorId: "uA", detail: "Relevé de pointeuse importé pour Zoé Roux : 2 badgeages" }])
  })
  it("rejouer le même relevé n'ajoute rien, même en double dans le fichier, même après une annulation", async () => {
    const again = await badges.processDeviceRows(db, A, rowsOf(`${FILE}\r\n       12\t2026-12-07 07:58:10`), NOW, { dryRun: false })
    assert.deepEqual([again.counts.NEW, again.counts.DUPLICATE], [0, 7])
    const first = await db.timeclockEvent.findFirstOrThrow({ where: { employeeId: "eA3", direction: "OUT" } })
    ok(await voidPunch(db, A, first.id, "erreur de badge", NOW))
    const third = await badges.processDeviceRows(db, A, rowsOf(FILE), NOW, { dryRun: false })
    assert.deepEqual([third.counts.NEW, third.counts.DUPLICATE], [0, 6], "un badgeage annulé ne revient pas")
    assert.equal(await db.timeclockEvent.count({ where: { companyId: "coA" } }), 6)
  })
  it("lignes écartées : badge inconnu, à venir, trop ancien, double appui", async () => {
    const report = await badges.processDeviceRows(db, A, rowsOf(["99\t2026-12-07 08:00:00", "12\t2026-12-08 10:00:01", "12\t2025-10-01 08:00:00", "12\t2026-12-07 17:05:30", "4\t2026-12-07 08:00:00"].join("\n")), NOW, { dryRun: false })
    assert.deepEqual(report.lines.map((l) => l.status), ["UNKNOWN_BADGE", "FUTURE", "TOO_OLD", "DOUBLE", "UNKNOWN_BADGE"])
    assert.deepEqual(report.lines.map((l) => l.employee), [null, "Petit Léo", "Petit Léo", "Petit Léo", null])
    assert.equal(report.counts.NEW, 0)
    assert.equal(await db.timeclockEvent.count({ where: { companyId: "coA" } }), 6)
  })
  it("mélange avec le téléphone : la pointeuse ferme l'arrivée faite au téléphone", async () => {
    ok(await badges.setBadge(db, A, "eA6", "20"))
    ok(await punchFromPhone(db, { companyId: "coA", employeeId: "eA6", position: null }, t("2026-12-08T07:00:00Z")))
    const report = await badges.processDeviceRows(db, A, rowsOf("20\t2026-12-08 09:30:00"), NOW, { dryRun: false })
    assert.deepEqual(report.lines.map((l) => [l.status, l.direction]), [["NEW", "OUT"]])
    assert.deepEqual((await events("eA6")).map((e) => `${e.source}:${e.direction}`), ["PHONE:IN", "DEVICE:OUT"])
  })
  it("une journée déjà validée n'est pas touchée", async () => {
    ok(await validateAttendance(db, A, "eA2", { day: "2026-12-07", status: "PRESENT", note: "" }, NOW))
    const report = await badges.processDeviceRows(db, A, rowsOf("12\t2026-12-07 19:00:00\n12\t2026-12-07 20:00:00"), NOW, { dryRun: false })
    assert.deepEqual(report.lines.map((l) => l.status), ["VALIDATED", "VALIDATED"])
    assert.equal((await events("eA2")).length, 4)
  })
  it("isolation : le même numéro dans une autre société ne touche que cette société", async () => {
    const report = await badges.processDeviceRows(db, B, rowsOf("12\t2026-12-07 08:00:00\n7\t2026-12-07 08:00:00"), NOW, { dryRun: false })
    assert.deepEqual(report.lines.map((l) => [l.status, l.employee]), [["NEW", "Durand Bob"], ["UNKNOWN_BADGE", null]])
    assert.deepEqual((await events("eB")).map((e) => [e.direction, e.createdById]), [["IN", "uB"]])
    assert.equal((await events("eA2")).length, 4)
  })
})

describe("pointeuses : bornes garanties en base", () => {
  const punch = (id: string, source: string, key: string | null, by: string | null, company = "coA", employee = "eA") =>
    db.$executeRawUnsafe(`INSERT INTO timeclock_events(id,"companyId","employeeId",at,day,direction,source,"deviceKey","createdById") VALUES ($1,$2,$3,'2026-12-01T08:00:00Z','2026-12-01','IN',$4::"PunchSource",$5,$6)`, id, company, employee, source, key, by)
  it("un badgeage de pointeuse porte sa clé et son importateur ; les autres sources n'en portent pas", async () => {
    await rejects(punch("d1", "DEVICE", null, "uA"), /timeclock_events_device_traced/)
    await rejects(punch("d2", "DEVICE", "4@2026-12-01T07:00:00Z", null), /timeclock_events_device_traced/)
    await rejects(punch("d3", "PHONE", "4@2026-12-01T07:00:00Z", null), /timeclock_events_device_traced/)
    await punch("d4", "DEVICE", "4@2026-12-01T07:00:00Z", "uA")
    await rejects(punch("d5", "DEVICE", "4@2026-12-01T07:00:00Z", "uA"), /23505|Unique/i)
    await punch("d6", "DEVICE", "4@2026-12-01T07:00:00Z", "uB", "coB", "eB")
    await punch("d7", "PHONE", null, null)
  })
})
