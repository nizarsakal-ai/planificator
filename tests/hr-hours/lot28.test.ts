/**
 * Heures RH, lot 28 — page des signatures : toutes les demandes de la société au même endroit, filtre par état, envoi
 * d'un document au salarié choisi, relance (une fois par 24 heures). Tests purs (filtre, relance, attente, contrat
 * proposé) et de câblage (service, action, page, onglet, notification du responsable).
 */
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { describe, it } from "node:test"
import {
  REMINDER_COOLDOWN_MS, SIGNATURE_FILTERS, STAFF_ERRORS, WAITING_ALERT_DAYS, daysWaiting, parseSignatureFilter, pickSignatureContract, reminderAllowed, waitingLabel,
} from "@/lib/hr-hours/staff.core"

const read = (p: string) => readFileSync(p, "utf8")
const d = (s: string) => new Date(s)

describe("filtre", () => {
  it("cinq filtres ; une valeur inconnue ou absente donne « toutes »", () => {
    assert.deepEqual(SIGNATURE_FILTERS.map((f) => [f.key, f.status]), [["toutes", null], ["attente", "PENDING"], ["signees", "SIGNED"], ["refusees", "DECLINED"], ["retirees", "WITHDRAWN"]])
    assert.equal(parseSignatureFilter("attente").status, "PENDING")
    for (const v of [undefined, "", "PENDING", ["attente"], "x"]) assert.equal(parseSignatureFilter(v).key, "toutes")
  })
})

describe("relance", () => {
  it("une relance au plus par 24 heures", () => {
    const now = d("2026-12-11T10:00:00Z")
    assert.equal(REMINDER_COOLDOWN_MS, 86400000)
    assert.ok(reminderAllowed(null, now))
    assert.ok(!reminderAllowed(d("2026-12-10T10:00:01Z"), now))
    assert.ok(reminderAllowed(d("2026-12-10T10:00:00Z"), now))
    assert.match(STAFF_ERRORS.reminderTooSoon, /24 heures/)
  })
  it("attente en jours entiers, signalée à partir de 7 jours", () => {
    const now = d("2026-12-11T10:00:00Z")
    assert.equal(daysWaiting(d("2026-12-11T09:00:00Z"), now), 0)
    assert.equal(daysWaiting(d("2026-12-10T09:00:00Z"), now), 1)
    assert.equal(daysWaiting(d("2026-12-12T09:00:00Z"), now), 0)
    assert.equal(WAITING_ALERT_DAYS, 7)
    assert.deepEqual([0, 1, 9].map(waitingLabel), ["envoyé aujourd'hui", "en attente depuis 1 jour", "en attente depuis 9 jours"])
  })
})

describe("contrat proposé pour l'envoi", () => {
  const today = d("2026-12-10T00:00:00Z")
  it("le contrat en cours, sinon le plus récent ; aucun s'il n'y en a pas", () => {
    const old = { id: "a", startDate: d("2025-01-01"), endDate: d("2025-12-31") }
    const cur = { id: "b", startDate: d("2026-01-01"), endDate: null }
    const next = { id: "c", startDate: d("2027-01-01"), endDate: null }
    assert.equal(pickSignatureContract([old, next, cur], today)?.id, "b")
    assert.equal(pickSignatureContract([old, next], today)?.id, "c")
    assert.equal(pickSignatureContract([old], today)?.id, "a")
    assert.equal(pickSignatureContract([], today), null)
  })
})

describe("câblage", () => {
  const page = read("src/app/(dashboard)/planning-horaire/signatures/page.tsx")
  const svc = read("src/lib/hr-hours/staff.service.ts")
  const actions = read("src/lib/actions/hr-staff.actions.ts")
  it("page réservée aux administrateurs du module, bornée à la société de la session", () => {
    assert.match(page, /const ctx = await hrHoursPageAccess\(\)\s*\n\s*if \(!ctx\) return <AdminOnlyNotice \/>/)
    assert.match(page, /listCompanySignatures\(prisma, ctx\.companyId, filter\.status, now\)/)
    assert.match(page, /where: \{ companyId: ctx\.companyId, active: true \}/)
    assert.match(page, /<HrHoursTabs active="signatures" \/>/)
    assert.match(page, /remindSignatureAction/)
    assert.match(page, /withdrawSignatureAction/)
    assert.match(page, /\/api\/pdf\/contrat-signe\/\$\{r\.id\}/)
  })
  it("onglet « Signatures » toujours affiché", () => {
    assert.match(read("src/components/hr-hours/HrHoursTabs.tsx"), /\{ key: "signatures", label: "Signatures", href: "\/planning-horaire\/signatures" \}/)
  })
  it("relance : verrou de la ligne, société de la session, attente seulement, 24 heures, notification sans contenu", () => {
    const fn = svc.slice(svc.indexOf("export async function remindSignature"), svc.indexOf("// ───────────────────────────── signature : côté salarié"))
    assert.match(fn, /FOR UPDATE/)
    assert.match(fn, /"companyId" = \$\{ctx\.companyId\}/)
    assert.match(fn, /fail\(STAFF_ERRORS\.notPending\)/)
    assert.match(fn, /reminderAllowed\(previous\?\.createdAt \?\? null, now\)/)
    assert.match(fn, /title: "Rappel : document à signer"/)
    assert.match(fn, /link: "\/mon-contrat"/)
    assert.doesNotMatch(fn, /title: s\.|body|terms/)
  })
  it("action : administrateur, identifiant contrôlé, heure du serveur", () => {
    const fn = actions.slice(actions.indexOf("export async function remindSignatureAction"))
    assert.match(fn.slice(0, 400), /return run\(async \(ctx\) => \{\s*const id = reqId\(form, "signatureId"\)\s*const r = await svc\.remindSignature\(prisma, ctx, id, serverNow\(\)\)/)
  })
  it("liste : société de la session ; 500 lignes au plus", () => {
    const fn = svc.slice(svc.indexOf("export async function listCompanySignatures"), svc.indexOf("export async function remindSignature"))
    assert.match(fn, /where: \{ companyId, \.\.\.\(status \? \{ status \} : \{\}\) \}/)
    assert.match(fn, /take: 500/)
    assert.match(fn, /groupBy\(\{ by: \["status"\], where: \{ companyId \}/)
  })
  it("le responsable prévenu d'une signature ou d'un refus arrive sur la page des signatures", () => {
    assert.match(svc, /link: "\/planning-horaire\/signatures" \} \}\)/)
  })
  it("formulaire d'envoi : les trois natures, modèles d'attestation, action existante", () => {
    const form = read("src/components/hr-hours/SignatureSendForm.tsx")
    assert.match(form, /^"use client"/)
    assert.match(form, /action=\{requestSignatureAction\}/)
    assert.match(form, /name="contractId"/)
    assert.match(form, /CONTRACT_KINDS\.map/)
    assert.match(form, /ATTESTATION_TEMPLATES\.map/)
  })
})
