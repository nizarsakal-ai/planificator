import { test } from "node:test"
import assert from "node:assert/strict"
import {
  parseEuroToCents,
  stayNights,
  summarizeHousingCosts,
  type CostStay,
} from "../../src/lib/housing/housing-costs"

const d = (s: string) => new Date(`${s}T00:00:00Z`)

function stay(over: Partial<CostStay> & Pick<CostStay, "id" | "startDate">): CostStay {
  return {
    teamName: "Équipe A",
    label: "Ville",
    endDate: over.startDate,
    cancelled: false,
    totalPriceCents: null,
    freeCancellationUntil: null,
    ...over,
  }
}

test("parseEuroToCents lit les montants français", () => {
  assert.equal(parseEuroToCents("312"), 31200)
  assert.equal(parseEuroToCents("312,5"), 31250)
  assert.equal(parseEuroToCents(" 1 250,50 € "), 125050)
  assert.equal(parseEuroToCents("1 250.05"), 125005)
  assert.equal(parseEuroToCents(""), null)
  assert.equal(parseEuroToCents(null), null)
  assert.equal(parseEuroToCents("abc"), undefined)
  assert.equal(parseEuroToCents("-12"), undefined)
  assert.equal(parseEuroToCents("12,345"), undefined)
})

test("stayNights compte les nuits, au moins une", () => {
  assert.equal(stayNights(d("2026-12-13"), d("2026-12-16")), 3)
  assert.equal(stayNights(d("2026-12-13"), d("2026-12-13")), 1)
})

test("summarizeHousingCosts : mois en cours, à venir et séjours sans prix", () => {
  const today = d("2026-12-13")
  const s = summarizeHousingCosts(
    [
      stay({ id: "a", startDate: d("2026-12-02"), totalPriceCents: 20000 }), // ce mois, passé
      stay({ id: "b", startDate: d("2026-12-20"), totalPriceCents: 30000 }), // ce mois, à venir
      stay({ id: "c", startDate: d("2026-12-22") }), // ce mois, à venir, sans prix
      stay({ id: "d", startDate: d("2027-01-05"), totalPriceCents: 10000 }), // mois prochain
      stay({ id: "e", startDate: d("2026-12-21"), totalPriceCents: 99900, cancelled: true }),
      stay({ id: "f", startDate: d("2026-12-13"), totalPriceCents: 5000 }), // commence aujourd'hui : en cours
    ],
    today,
  )
  assert.equal(s.month, "2026-12")
  assert.equal(s.monthStays, 4)
  assert.equal(s.monthTotalCents, 55000)
  assert.equal(s.monthStaysWithoutPrice, 1)
  assert.equal(s.upcomingStays, 3)
  assert.equal(s.upcomingTotalCents, 40000)
  assert.equal(s.upcomingStaysWithoutPrice, 1)
})

test("summarizeHousingCosts : annulations gratuites qui se terminent sous 3 jours", () => {
  const today = d("2026-12-13")
  const s = summarizeHousingCosts(
    [
      stay({ id: "today", teamName: "B", startDate: d("2026-12-20"), freeCancellationUntil: d("2026-12-13") }),
      stay({ id: "in3", teamName: "A", startDate: d("2026-12-20"), freeCancellationUntil: d("2026-12-16"), totalPriceCents: 1000 }),
      stay({ id: "in4", startDate: d("2026-12-20"), freeCancellationUntil: d("2026-12-17") }),
      stay({ id: "past", startDate: d("2026-12-20"), freeCancellationUntil: d("2026-12-12") }),
      stay({ id: "cancelled", startDate: d("2026-12-20"), freeCancellationUntil: d("2026-12-14"), cancelled: true }),
      stay({ id: "started", startDate: d("2026-12-13"), freeCancellationUntil: d("2026-12-13") }),
    ],
    today,
  )
  assert.deepEqual(
    s.deadlines.map((x) => [x.id, x.daysLeft]),
    [
      ["today", 0],
      ["in3", 3],
    ],
  )
  assert.equal(s.deadlines[1].totalPriceCents, 1000)
  assert.equal(s.deadlines[1].until, "2026-12-16")
})

import { paidPriceSummary } from "../../src/lib/housing/housing-costs"

test("prix payé d'un logement du carnet : moyenne par nuit, annulés et séjours sans prix exclus", () => {
  const d = (iso: string) => new Date(`${iso}T00:00:00Z`)
  assert.equal(paidPriceSummary([]), null)
  assert.equal(paidPriceSummary([{ startDate: d("2026-12-01"), endDate: d("2026-12-03"), cancelled: false, totalPriceCents: null }]), null)
  assert.deepEqual(
    paidPriceSummary([
      { startDate: d("2026-12-07"), endDate: d("2026-12-10"), cancelled: false, totalPriceCents: 37315 },
      { startDate: d("2026-11-04"), endDate: d("2026-11-05"), cancelled: false, totalPriceCents: 9000 },
      { startDate: d("2026-11-22"), endDate: d("2026-12-02"), cancelled: true, totalPriceCents: 163911 },
      { startDate: d("2026-10-01"), endDate: d("2026-10-03"), cancelled: false, totalPriceCents: null },
    ]),
    { stays: 2, nights: 4, totalCents: 46315, perNightCents: 11579 },
  )
})
