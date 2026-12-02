/**
 * Archivage automatique : un chantier terminé garde au moins 15 jours avant d'être archivé (photos d'engins encore
 * ajoutables et envoyables), quel que soit le réglage de la société ; un réglage plus long est respecté.
 */
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { describe, it } from "node:test"
import { WORKSITE_ARCHIVE_MIN_DELAY_HOURS, archiveDueAt, effectiveArchiveDelayHours, isArchiveDue } from "@/lib/chantiers/archive-delay"

const completedAt = new Date("2026-11-10T08:00:00.000Z")
const plus = (days: number, ms = 0) => new Date(completedAt.getTime() + days * 86_400_000 + ms)

describe("marge d'archivage d'un chantier terminé", () => {
  it("plancher de 15 jours : l'ancien défaut de 48 h, zéro, négatif ou absent n'archivent pas plus tôt", () => {
    assert.equal(WORKSITE_ARCHIVE_MIN_DELAY_HOURS, 360)
    for (const configured of [48, 0, -5, null, undefined, Number.NaN]) assert.equal(effectiveArchiveDelayHours(configured), 360, String(configured))
  })
  it("un réglage plus long que 15 jours est respecté", () => {
    assert.equal(effectiveArchiveDelayHours(720), 720)
    assert.equal(isArchiveDue(plus(20), completedAt, 720), false)
    assert.equal(isArchiveDue(plus(30), completedAt, 720), true)
  })
  it("pas d'archivage à 48 h ni à 14 jours ; archivage à 15 jours pile", () => {
    assert.equal(isArchiveDue(plus(2), completedAt, 48), false)
    assert.equal(isArchiveDue(plus(14), completedAt, 48), false)
    assert.equal(isArchiveDue(plus(15, -1), completedAt, 48), false)
    assert.equal(isArchiveDue(plus(15), completedAt, 48), true)
    assert.equal(archiveDueAt(completedAt, 48).toISOString(), "2026-11-25T08:00:00.000Z")
  })
  it("le cron applique cette règle, sans délai de 48 h codé en dur", () => {
    const cron = readFileSync("src/app/api/cron/chantiers/route.ts", "utf8")
    assert.match(cron, /isArchiveDue\(now, w\.completedAt!, delayByCompany\.get\(w\.companyId\)\)/)
    assert.doesNotMatch(cron, /\?\? 48/)
  })
  it("désarchivage : bouton sur un chantier archivé, date d'archivage effacée, fin remise à maintenant", () => {
    const ui = readFileSync("src/components/chantiers/ChantierStatusActions.tsx", "utf8")
    assert.match(ui, /currentStatus === "ARCHIVED" && \([\s\S]*handleStatus\("COMPLETED"\)[\s\S]*Désarchiver le chantier/)
    const action = readFileSync("src/lib/actions/chantier.actions.ts", "utf8")
    assert.match(action, /if \(status === "COMPLETED"\) data\.completedAt = new Date\(\)/)
    assert.match(action, /worksite\.status === "ARCHIVED" && status !== "ARCHIVED"\) data\.archivedAt = null/)
  })
})
