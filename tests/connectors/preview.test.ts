import { test } from "node:test"
import assert from "node:assert/strict"
import { describeStagedRecord, formatEventPeriod } from "../../src/lib/connectors/preview"

const flat = (r: { title: string; details: { label: string; value: string }[] }) => `${r.title} | ${r.details.map((d) => `${d.label} : ${d.value}`).join(" | ")}`
// Les espaces insécables d'Intl sont ramenés à des espaces simples pour comparer.
const plain = (s: string) => s.replace(/[  ]/g, " ")

test("agenda : événement horodaté affiché en heure française (hiver, UTC+1)", () => {
  const r = describeStagedRecord("google_calendar", "events", { title: "Train to Paris Montparnasse", allDay: false, startsAt: "2026-12-01T17:10:00Z", endsAt: "2026-12-01T22:22:00Z", location: "Toulouse Matabiau", cancelled: false })
  assert.equal(plain(flat(r)), "Train to Paris Montparnasse | Quand : 01/12/2026 de 18:10 à 23:22 | Lieu : Toulouse Matabiau")
})

test("agenda : heure d'été (UTC+2) et événement à cheval sur deux jours", () => {
  assert.equal(plain(formatEventPeriod("2026-07-01T08:00:00Z", "2026-07-01T09:30:00Z", false)!), "01/07/2026 de 10:00 à 11:30")
  assert.equal(plain(formatEventPeriod("2026-12-01T22:30:00Z", "2026-12-02T05:00:00Z", false)!), "Du 01/12/2026 23:30 au 02/12/2026 06:00")
  assert.equal(plain(formatEventPeriod("2026-12-01T17:10:00+01:00", null, false)!), "01/12/2026 à 17:10")
})

test("agenda : journée entière, la fin fournie par Google est exclue", () => {
  assert.equal(formatEventPeriod("2026-12-24", "2026-12-25", true), "24/12/2026 (journée entière)")
  assert.equal(formatEventPeriod("2026-12-24", "2026-12-27", true), "Du 24/12/2026 au 26/12/2026 (journées entières)")
})

test("agenda : événement annulé ou sans titre, dates absentes ou invalides", () => {
  assert.equal(flat(describeStagedRecord("google_calendar", "events", { title: null, startsAt: null, endsAt: null, allDay: false, location: null, cancelled: true })), "Événement annulé | État : Annulé")
  assert.equal(flat(describeStagedRecord("google_calendar", "events", { startsAt: "n'importe quoi" })), "Événement sans titre | ")
})

test("slack, shopify, mailchimp : phrases lisibles", () => {
  assert.equal(flat(describeStagedRecord("slack", "channels", { name: "général", members: 4 })), "#général | Membres : 4")
  assert.equal(plain(flat(describeStagedRecord("shopify", "orders", { number: "#1001", totalCents: 12990, currency: "EUR", status: "paid", orderedOn: "2026-11-30" }))), "Commande #1001 | Montant : 129,90 € | Paiement : Payée | Date : 30/11/2026")
  assert.equal(flat(describeStagedRecord("shopify", "customers", { name: "Ada Martin", email: "ada@example.test", ordersCount: 2 })), "Ada Martin | Courriel : ada@example.test | Commandes : 2")
  assert.equal(flat(describeStagedRecord("shopify", "customers", { name: null, email: "ada@example.test", ordersCount: 0 })), "ada@example.test | Commandes : 0")
  assert.equal(flat(describeStagedRecord("mailchimp", "contacts", { email: "ada@example.test", consent: true, status: "subscribed", subscribedOn: "2026-10-02" })), "ada@example.test | Abonnement : Abonné | Consentement : Oui | Depuis le : 02/10/2026")
})

test("contenu inattendu : jamais d'exception ni de texte entre accolades", () => {
  for (const payload of [null, undefined, "texte", 12, [], [1, 2], { a: { b: 1 }, c: "ok", d: true, e: 3 }]) {
    const r = describeStagedRecord("slack", "inconnu", payload)
    assert.equal(r.title, "Élément reçu")
    assert.ok(!/[{}]/.test(flat(r)))
  }
  assert.equal(flat(describeStagedRecord("slack", "inconnu", { a: { b: 1 }, c: "ok", d: true, e: 3 })), "Élément reçu | c : ok | d : Oui | e : 3")
  assert.equal(flat(describeStagedRecord("shopify", "orders", { totalCents: 500, currency: "???" })).startsWith("Commande | Montant : "), true)
})
