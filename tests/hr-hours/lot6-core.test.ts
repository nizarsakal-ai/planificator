/**
 * Heures RH, lot 6 : règles pures de la messagerie interne et des relevés de pointeuse. Données synthétiques, aucune base.
 */
import assert from "node:assert/strict"
import { describe, it } from "node:test"
import { isHrMessagingEnabled } from "@/lib/hr-hours/hr-messaging-feature-flag"
import { isHrBadgeReaderEnabled } from "@/lib/hr-hours/hr-badge-reader-feature-flag"
import { CHAT_ERRORS, conversationLabel, directKeyOf, planBody, planGroupMembers, planTitle, preview, shouldNotify, unreadCount } from "@/lib/hr-hours/staff-chat.core"
import { BADGE_ERRORS, ageSkip, deviceKeyOf, normalizeBadge, parseDeviceText, placeDevicePunch, planBadgeCode, type TimelinePunch } from "@/lib/hr-hours/badge-reader.core"

const at = (iso: string) => new Date(iso)
const day = (d: string) => new Date(`${d}T00:00:00Z`)

describe("drapeaux du lot 6", () => {
  it("messagerie : il faut le module ET le drapeau, exactement « true »", () => {
    assert.equal(isHrMessagingEnabled({}), false)
    assert.equal(isHrMessagingEnabled({ HR_MESSAGING_ENABLED: "true" }), false)
    assert.equal(isHrMessagingEnabled({ HR_HOURS_ENABLED: "true", HR_MESSAGING_ENABLED: "1" }), false)
    assert.equal(isHrMessagingEnabled({ HR_HOURS_ENABLED: "true", HR_MESSAGING_ENABLED: "true" }), true)
  })
  it("pointeuses : il faut le module, le pointage étendu ET le drapeau", () => {
    assert.equal(isHrBadgeReaderEnabled({ HR_HOURS_ENABLED: "true", HR_BADGE_READER_ENABLED: "true" }), false)
    assert.equal(isHrBadgeReaderEnabled({ HR_ATTENDANCE_ENABLED: "true", HR_BADGE_READER_ENABLED: "true" }), false)
    assert.equal(isHrBadgeReaderEnabled({ HR_HOURS_ENABLED: "true", HR_ATTENDANCE_ENABLED: "true" }), false)
    assert.equal(isHrBadgeReaderEnabled({ HR_HOURS_ENABLED: "true", HR_ATTENDANCE_ENABLED: "true", HR_BADGE_READER_ENABLED: "true" }), true)
  })
})

describe("messagerie : texte et participants", () => {
  it("message : bords retirés, fins de ligne unifiées, vide ou trop long refusé", () => {
    assert.deepEqual(planBody("  Bonjour\r\nà demain  "), { ok: true, value: "Bonjour\nà demain" })
    assert.deepEqual(planBody("a\n\n\n\n\n\nb"), { ok: true, value: "a\n\n\nb" })
    assert.deepEqual(planBody("   \n "), { ok: false, error: CHAT_ERRORS.body })
    assert.equal(planBody("x".repeat(2000)).ok, true)
    assert.deepEqual(planBody("x".repeat(2001)), { ok: false, error: CHAT_ERRORS.body })
  })
  it("un message reste du texte : aucune balise n'est interprétée ni retirée", () => {
    assert.deepEqual(planBody("<b>gras</b> & <script>"), { ok: true, value: "<b>gras</b> & <script>" })
  })
  it("nom de groupe : espaces réduits, 1 à 80 caractères", () => {
    assert.deepEqual(planTitle("  Équipe   du matin "), { ok: true, value: "Équipe du matin" })
    assert.deepEqual(planTitle(" "), { ok: false, error: CHAT_ERRORS.title })
    assert.deepEqual(planTitle("x".repeat(81)), { ok: false, error: CHAT_ERRORS.title })
  })
  it("conversation à deux : même clé dans les deux sens, jamais avec soi-même", () => {
    assert.equal(directKeyOf("b", "a"), "a:b")
    assert.equal(directKeyOf("a", "b"), "a:b")
    assert.equal(directKeyOf("a", "a"), null)
    assert.equal(directKeyOf("a", ""), null)
  })
  it("groupe : doublons et auteur retirés ; de 1 à 49 autres membres", () => {
    assert.deepEqual(planGroupMembers("me", ["a", "b", "a", "me"]), { ok: true, value: ["a", "b"] })
    assert.deepEqual(planGroupMembers("me", ["me"]), { ok: false, error: CHAT_ERRORS.members })
    assert.equal(planGroupMembers("me", Array.from({ length: 49 }, (_, i) => `e${i}`)).ok, true)
    assert.deepEqual(planGroupMembers("me", Array.from({ length: 50 }, (_, i) => `e${i}`)), { ok: false, error: CHAT_ERRORS.members })
  })
})

describe("messagerie : non-lus et notification", () => {
  const messages = [{ authorId: "a", createdAt: at("2026-12-08T08:00:00Z") }, { authorId: "me", createdAt: at("2026-12-08T08:05:00Z") }, { authorId: "a", createdAt: at("2026-12-08T08:10:00Z") }]
  it("non-lus : seulement les messages des autres, après la dernière lecture", () => {
    assert.equal(unreadCount(messages, "me", null), 2)
    assert.equal(unreadCount(messages, "me", at("2026-12-08T08:00:00Z")), 1)
    assert.equal(unreadCount(messages, "me", at("2026-12-08T08:10:00Z")), 0)
  })
  it("notification : pour le premier message non lu seulement", () => {
    assert.equal(shouldNotify(null, null), true, "conversation neuve")
    assert.equal(shouldNotify(null, at("2026-12-08T08:00:00Z")), false, "jamais ouverte, déjà prévenu")
    assert.equal(shouldNotify(at("2026-12-08T08:00:00Z"), at("2026-12-08T08:00:00Z")), true, "tout lu")
    assert.equal(shouldNotify(at("2026-12-08T08:00:00Z"), at("2026-12-08T08:10:00Z")), false, "un message attend déjà")
  })
  it("nom affiché et aperçu", () => {
    assert.equal(conversationLabel("Atelier", ["Ana"]), "Atelier")
    assert.equal(conversationLabel(null, ["Ana Martin"]), "Ana Martin")
    assert.equal(conversationLabel(null, ["A", "B", "C", "D", "E"]), "A, B, C et 2 autres")
    assert.equal(conversationLabel(null, ["A", "B", "C", "D"]), "A, B, C et 1 autre")
    assert.equal(conversationLabel(null, []), "Conversation")
    assert.equal(preview("ligne 1\n  ligne 2"), "ligne 1 ligne 2")
    assert.equal(preview("x".repeat(100)).length, 80)
    assert.ok(preview("x".repeat(100)).endsWith("…"))
  })
})

describe("pointeuses : numéro de badge", () => {
  it("chiffres : zéros de tête retirés ; lettres en majuscules ; espaces et signes refusés", () => {
    assert.equal(normalizeBadge(" 0012 "), "12")
    assert.equal(normalizeBadge("000"), "0")
    assert.equal(normalizeBadge("a7"), "A7")
    assert.equal(normalizeBadge('"15"'), "15")
    for (const bad of ["", "1 2", "12-3", "é1", "x".repeat(25)]) assert.equal(normalizeBadge(bad), null, bad)
    assert.deepEqual(planBadgeCode("12 3"), { ok: false, error: BADGE_ERRORS.code })
    assert.deepEqual(planBadgeCode("007"), { ok: true, value: "7" })
  })
})

describe("pointeuses : lecture du relevé", () => {
  it("relevé à tabulations : badge, date et heure ; les autres colonnes sont ignorées", () => {
    const r = parseDeviceText("        1\t2026-12-07 08:57:44\t1\t0\t1\t0\r\n       12\t2026-12-07 17:02:03\t1\t1\t1\t0\r\n")
    assert.ok(r.ok)
    assert.deepEqual(r.value.rows, [{ line: 1, badge: "1", day: "2026-12-07", minute: 537, second: 44 }, { line: 2, badge: "12", day: "2026-12-07", minute: 1022, second: 3 }])
    assert.deepEqual(r.value.rejected, [])
  })
  it("tableur : titres ignorés, date française, point-virgule, sans secondes", () => {
    const r = parseDeviceText("﻿Badge;Nom;Date\n0007;Dupont;07/12/2026 8:05\n7,Dupont,07/12/2026 12:00:30\n")
    assert.ok(r.ok)
    assert.deepEqual(r.value.rows, [{ line: 2, badge: "7", day: "2026-12-07", minute: 485, second: 0 }, { line: 3, badge: "7", day: "2026-12-07", minute: 720, second: 30 }])
    assert.deepEqual(r.value.rejected, [])
  })
  it("lignes illisibles mises de côté avec leur numéro, sans bloquer les autres", () => {
    const r = parseDeviceText("1\t2026-12-07 08:00:00\nn'importe quoi\n\n?? 2026-12-07 09:00:00\n2\t2026-02-30 09:00:00\n3\t2026-12-07 25:00:00\n")
    assert.ok(r.ok)
    assert.deepEqual(r.value.rows.map((x) => x.line), [1])
    assert.deepEqual(r.value.rejected, [{ line: 2, reason: "Date et heure introuvables" }, { line: 4, reason: "Numéro de badge illisible" }, { line: 5, reason: "Date ou heure impossible" }, { line: 6, reason: "Date ou heure impossible" }])
  })
  it("fichier sans badgeage, ou trop long : refusé", () => {
    assert.deepEqual(parseDeviceText("Badge;Date\n"), { ok: false, error: BADGE_ERRORS.empty })
    assert.deepEqual(parseDeviceText(""), { ok: false, error: BADGE_ERRORS.empty })
    assert.deepEqual(parseDeviceText(Array.from({ length: 5001 }, () => "1\t2026-12-07 08:00:00").join("\n")), { ok: false, error: BADGE_ERRORS.tooMany })
    assert.equal(parseDeviceText(Array.from({ length: 5000 }, () => "1\t2026-12-07 08:00:00").join("\n")).ok, true)
  })
})

describe("pointeuses : clé, âge et sens", () => {
  it("clé d'une ligne : badge et instant à la seconde", () => {
    assert.equal(deviceKeyOf("12", at("2026-12-07T07:57:44.000Z")), "12@2026-12-07T07:57:44Z")
  })
  it("un badgeage à venir ou de plus de 400 jours n'est pas repris", () => {
    const now = at("2026-12-08T09:00:00Z")
    assert.equal(ageSkip(at("2026-12-08T09:00:01Z"), now), "FUTURE")
    assert.equal(ageSkip(at("2026-12-08T09:00:00Z"), now), null)
    assert.equal(ageSkip(at("2025-11-03T08:59:59Z"), now), "TOO_OLD")
    assert.equal(ageSkip(at("2025-11-03T09:00:00Z"), now), null)
  })
  it("sens déduit de l'ordre : arrivée, départ, arrivée… ; un départ garde le jour de son arrivée", () => {
    const timeline: TimelinePunch[] = []
    const place = (iso: string, local: string) => { const p = placeDevicePunch(timeline, at(iso), day(local)); if (!p.skip) timeline.push({ at: at(iso), direction: p.direction, day: p.day }); return p }
    assert.deepEqual(place("2026-12-07T21:00:00Z", "2026-12-07"), { skip: null, direction: "IN", day: day("2026-12-07") })
    assert.deepEqual(place("2026-12-08T04:00:00Z", "2026-12-08"), { skip: null, direction: "OUT", day: day("2026-12-07") }, "départ après minuit")
    assert.deepEqual(place("2026-12-08T04:00:30Z", "2026-12-08"), { skip: "DOUBLE" })
    assert.deepEqual(place("2026-12-08T20:00:00Z", "2026-12-08"), { skip: null, direction: "IN", day: day("2026-12-08") })
  })
  it("une arrivée restée sans départ plus de 16 heures n'attend plus : le badgeage suivant est une arrivée", () => {
    const timeline: TimelinePunch[] = [{ at: at("2026-12-07T07:00:00Z"), direction: "IN", day: day("2026-12-07") }]
    assert.deepEqual(placeDevicePunch(timeline, at("2026-12-07T23:00:00Z"), day("2026-12-08")), { skip: null, direction: "OUT", day: day("2026-12-07") })
    assert.deepEqual(placeDevicePunch(timeline, at("2026-12-07T23:00:01Z"), day("2026-12-08")), { skip: null, direction: "IN", day: day("2026-12-08") })
  })
  it("un badgeage placé avant ceux déjà connus ne regarde que ce qui le précède", () => {
    const timeline: TimelinePunch[] = [{ at: at("2026-12-07T16:00:00Z"), direction: "IN", day: day("2026-12-07") }]
    assert.deepEqual(placeDevicePunch(timeline, at("2026-12-07T07:00:00Z"), day("2026-12-07")), { skip: null, direction: "IN", day: day("2026-12-07") })
  })
})
