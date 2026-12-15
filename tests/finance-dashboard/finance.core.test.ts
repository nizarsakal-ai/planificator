import { describe, it } from "node:test"
import assert from "node:assert/strict"
import { invoicesHref, periodDays, quotesHref } from "@/lib/finance-dashboard/finance-links"
import {
  acceptanceBp, bucketsOf, computeFinanceReport, granularityFromParam, importedPaidCents, monthRangeFromParams,
  rangeOf, shareBp, splitReceivable, splitTotal, yearRange, type FinanceFacts, type ReceivableFact,
} from "../../src/lib/finance-dashboard/finance.core"

const c = (euros: number) => BigInt(Math.round(euros * 100))
const d = (iso: string) => new Date(`${iso}T10:00:00Z`)
const TODAY = d("2026-12-13")

function fact(over: Partial<ReceivableFact> = {}): ReceivableFact {
  return {
    key: "n:1", issueDate: d("2026-11-27"), dueDate: d("2026-12-27"),
    ttcCents: c(1200), htCents: c(1000), creditedTTCCents: c(0), creditedHTCents: c(0),
    paidCents: c(0), forcedOverdue: false, ...over,
  }
}

describe("répartition d'une facture", () => {
  it("non payée, échéance à venir : tout « à venir »", () => {
    assert.deepEqual(splitReceivable(fact(), TODAY), { paid: c(0), upcoming: c(1200), overdue: c(0), unknown: c(0) })
  })
  it("échéance passée : le reste dû est « en retard », le payé reste payé", () => {
    const s = splitReceivable(fact({ dueDate: d("2026-12-12"), paidCents: c(200) }), TODAY)
    assert.deepEqual(s, { paid: c(200), upcoming: c(0), overdue: c(1000), unknown: c(0) })
  })
  it("échéance aujourd'hui : pas encore en retard", () => {
    assert.equal(splitReceivable(fact({ dueDate: d("2026-12-13") }), TODAY).overdue, c(0))
  })
  it("jour de Paris : 12/12 à 23 h 30 (22 h 30 UTC) est la veille, 13/12 à 0 h 30 (12/12 23 h 30 UTC) est aujourd'hui", () => {
    assert.equal(splitReceivable(fact({ dueDate: new Date("2026-12-12T22:30:00Z") }), TODAY).overdue, c(1200))
    assert.equal(splitReceivable(fact({ dueDate: new Date("2026-12-12T23:30:00Z") }), TODAY).overdue, c(0))
  })
  it("avoir partiel déduit, trop-perçu plafonné : la somme des parts vaut toujours le net", () => {
    const s = splitReceivable(fact({ creditedTTCCents: c(200), paidCents: c(1500) }), TODAY)
    assert.deepEqual(s, { paid: c(1000), upcoming: c(0), overdue: c(0), unknown: c(0) })
  })
  it("avoir supérieur au montant : net nul, aucune part négative", () => {
    assert.equal(splitTotal(splitReceivable(fact({ creditedTTCCents: c(1500) }), TODAY)), c(0))
  })
  it("paiement inconnu : tout « à vérifier »", () => {
    assert.deepEqual(splitReceivable(fact({ paidCents: null }), TODAY), { paid: c(0), upcoming: c(0), overdue: c(0), unknown: c(1200) })
  })
  it("statut importé « en retard » sans échéance : en retard", () => {
    assert.equal(splitReceivable(fact({ dueDate: null, forcedOverdue: true }), TODAY).overdue, c(1200))
  })
  it("sans échéance ni retard forcé : à venir", () => {
    assert.equal(splitReceivable(fact({ dueDate: null }), TODAY).upcoming, c(1200))
  })
})

describe("statuts importés", () => {
  it("payée ⇒ tout payé ; émise et en retard ⇒ rien de payé ; partielle et inconnue ⇒ inconnu ; annulée ⇒ exclue", () => {
    assert.equal(importedPaidCents("PAID", c(50)), c(50))
    assert.equal(importedPaidCents("ISSUED", c(50)), c(0))
    assert.equal(importedPaidCents("OVERDUE", c(50)), c(0))
    assert.equal(importedPaidCents("PARTIALLY_PAID", c(50)), null)
    assert.equal(importedPaidCents("UNKNOWN", c(50)), null)
    assert.equal(importedPaidCents("CANCELLED", c(50)), undefined)
  })
})

describe("périodes", () => {
  it("année par défaut = année en cours à Paris (31/12 23 h 30 UTC = 1er janvier à Paris)", () => {
    assert.equal(yearRange(null, new Date("2026-12-31T23:30:00Z")).firstMonth, "2027-01")
    assert.equal(yearRange("2025", TODAY).lastMonth, "2025-12")
    assert.equal(yearRange("abc", TODAY).firstMonth, "2026-01")
  })
  it("plage du/au valide, sinon année en cours (inversée, trop longue, mal formée)", () => {
    assert.deepEqual([monthRangeFromParams("2026-03", "2026-05", TODAY).firstMonth, monthRangeFromParams("2026-03", "2026-05", TODAY).lastMonth], ["2026-03", "2026-05"])
    assert.equal(monthRangeFromParams("2026-05", "2026-03", TODAY).firstMonth, "2026-01")
    assert.equal(monthRangeFromParams("2023-01", "2026-12", TODAY).firstMonth, "2026-01")
    assert.equal(monthRangeFromParams("2026-13", "2026-12", TODAY).firstMonth, "2026-01")
    assert.equal(monthRangeFromParams("2026-01'; --", "2026-12", TODAY).firstMonth, "2026-01")
  })
  it("granularité : mois par défaut", () => {
    assert.equal(granularityFromParam("trimestre"), "trimestre")
    assert.equal(granularityFromParam("total"), "total")
    assert.equal(granularityFromParam("x"), "mois")
  })
  it("groupes : 12 mois, 4 trimestres, total ; année affichée si la plage chevauche deux années", () => {
    const y = rangeOf("2026-01", "2026-12")
    assert.equal(bucketsOf(y, "mois").length, 12)
    assert.equal(bucketsOf(y, "mois")[0].label, "janv.")
    assert.deepEqual(bucketsOf(y, "trimestre").map((b) => b.label), ["T1 2026", "T2 2026", "T3 2026", "T4 2026"])
    assert.deepEqual(bucketsOf(y, "total").map((b) => b.key), ["total"])
    assert.equal(bucketsOf(rangeOf("2025-11", "2026-02"), "mois")[0].label, "nov. 25")
  })
})

describe("rapport d'une période", () => {
  const facts: FinanceFacts = {
    receivables: [
      fact({ key: "a", issueDate: d("2026-01-10"), dueDate: d("2026-02-10"), paidCents: c(1200) }), // payée
      fact({ key: "b", issueDate: d("2026-03-05"), dueDate: d("2026-04-05"), paidCents: c(300) }), // en retard 900
      fact({ key: "c", issueDate: d("2026-12-01"), dueDate: d("2026-12-31") }), // à venir 1200
      fact({ key: "d", issueDate: d("2026-03-20"), paidCents: null, creditedTTCCents: c(200), creditedHTCents: c(100) }), // à vérifier 1000
      fact({ key: "hors", issueDate: d("2025-12-31"), paidCents: c(0), dueDate: d("2026-01-15") }), // hors période
    ],
    unlinkedCredits: [{ issueDate: d("2026-06-01"), ttcCents: c(120), htCents: c(100) }, { issueDate: d("2025-06-01"), ttcCents: c(999), htCents: c(999) }],
    quotes: [
      { status: "ACCEPTED", issueDate: d("2026-01-05"), ttcCents: c(1000) },
      { status: "CONVERTED", issueDate: d("2026-01-06"), ttcCents: c(500) },
      { status: "REFUSED", issueDate: d("2026-03-01"), ttcCents: c(300) },
      { status: "EXPIRED", issueDate: d("2026-03-02"), ttcCents: c(100) },
      { status: "SENT", issueDate: d("2026-12-02"), ttcCents: c(50) },
      { status: "DRAFT", issueDate: d("2026-12-02"), ttcCents: c(9999) },
    ],
    expenses: [{ date: d("2026-04-01"), htCents: c(700), ttcCents: c(840) }, { date: d("2027-01-01"), htCents: c(1), ttcCents: c(1) }],
  }
  const r = computeFinanceReport(facts, rangeOf("2026-01", "2026-12"), "mois", TODAY)

  it("parts : payé 1 500, à venir 1 200, en retard 900, à vérifier 1 000 ; somme = facturé", () => {
    assert.deepEqual(r.split, { paid: c(1500), upcoming: c(1200), overdue: c(900), unknown: c(1000) })
    assert.equal(r.billedTTC, c(4600))
    assert.equal(r.creditsTTC, c(200))
  })
  it("avoir non rattaché de la période déduit du facturé, celui d'une autre année ignoré", () => {
    assert.equal(r.unlinkedCreditsTTC, c(120))
    assert.equal(r.revenueTTC, c(4480))
    assert.equal(r.revenueHT, c(3900 - 100))
  })
  it("dépenses validées de la période et marge HT", () => {
    assert.equal(r.expensesHT, c(700))
    assert.equal(r.marginHT, c(3800 - 700))
  })
  it("série mensuelle complète, et somme des mois = total", () => {
    assert.equal(r.series.length, 12)
    assert.equal(r.series[2].overdue, c(900))
    assert.equal(r.series[2].unknown, c(1000))
    assert.equal(r.series.reduce((t, s) => t + splitTotal(s), BigInt(0)), r.billedTTC)
  })
  it("devis : brouillons exclus ; acceptés = acceptés + convertis ; taux = acceptés / décidés", () => {
    assert.deepEqual(r.quotes, { total: 5, pending: 1, accepted: 2, refused: 1, expired: 1 })
    assert.equal(r.quotedTTC, c(1950))
    assert.equal(acceptanceBp(r.quotes), 5000)
    assert.equal(r.quoteSeries[0].accepted, 2)
  })
  it("trimestres et total : mêmes montants que les mois", () => {
    const q = computeFinanceReport(facts, rangeOf("2026-01", "2026-12"), "trimestre", TODAY)
    assert.equal(q.series.length, 4)
    assert.equal(splitTotal(q.series[0]), c(1200 + 900 + 300 + 1000))
    const t = computeFinanceReport(facts, rangeOf("2026-01", "2026-12"), "total", TODAY)
    assert.deepEqual(t.series[0].paid, r.split.paid)
  })
  it("parts en points de base, nulles si rien de facturé", () => {
    assert.equal(shareBp(c(1500), c(4600)), 3260)
    assert.equal(shareBp(c(1), c(0)), null)
    assert.equal(acceptanceBp({ total: 1, pending: 1, accepted: 0, refused: 0, expired: 0 }), null)
  })
})

// ─── Liens vers les listes filtrées ──────────────────────────────────────────
describe("liens du tableau de bord financier", () => {
  it("liens : bornes de période, y compris février bissextile et décembre", () => {
    assert.deepEqual(periodDays({ firstMonth: "2026-01", lastMonth: "2026-12" }), { du: "2026-01-01", au: "2026-12-31" })
    assert.deepEqual(periodDays({ firstMonth: "2028-02", lastMonth: "2028-02" }), { du: "2028-02-01", au: "2028-02-29" })
    assert.deepEqual(periodDays({ firstMonth: "2026-03", lastMonth: "2026-04" }), { du: "2026-03-01", au: "2026-04-30" })
  })

  it("liens : factures et devis filtrés comme le chiffre cliqué", () => {
    const range = { firstMonth: "2026-01", lastMonth: "2026-12" }
    assert.equal(invoicesHref("all"), "/factures")
    assert.equal(invoicesHref("all", range), "/factures?du=2026-01-01&au=2026-12-31")
    assert.equal(invoicesHref("paid", range), "/factures?statut=PAID&du=2026-01-01&au=2026-12-31")
    assert.equal(invoicesHref("upcoming", range), "/factures?statut=SENT&du=2026-01-01&au=2026-12-31")
    assert.equal(invoicesHref("overdue"), "/factures?retard=1")
    assert.equal(quotesHref(), "/devis")
    assert.equal(quotesHref("ACCEPTED", range), "/devis?statut=ACCEPTED&du=2026-01-01&au=2026-12-31")
  })
})
