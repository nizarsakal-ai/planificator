import assert from "node:assert/strict"
import { describe, it } from "node:test"
import { extractBookingReference, notesWithReference, parseBookingCancellation } from "@/lib/booking/booking-cancellation"

const from = "noreply@booking.com"
const subject = "Réservation à l’établissement Appartement \"EXEMPLE\" 4 Lits Parking annulée"
const CANCELLED_BODY = `Numéro de réservation : 1234567890
Code confidentiel : 0000
Votre réservation a bien été annulée gratuitement
Bonjour Client,
Nous vous confirmons que votre réservation à l’établissement Appartement "EXEMPLE" 4 Lits Parking a été annulée. Vous n’avez rien à faire.
Appartement "EXEMPLE" 4 Lits Parking
17 Rue des Essais, Rouen, 76000, France
ANNULÉE
Vous avez réservé pour 6 adultes
Arrivée mercredi 16 décembre 2026
Départ mercredi 23 décembre 2026
Numéro de réservation 1234567890`

describe("annulation confirmée par Booking", () => {
  it("lit numéro, adresse et dates", () => {
    assert.deepEqual(parseBookingCancellation({ from, subject, bodyText: CANCELLED_BODY }), { reference: "1234567890", address: "17 Rue des Essais", city: "Rouen", zipCode: "76000", startDate: "2026-12-16", endDate: "2026-12-23" })
    assert.ok(parseBookingCancellation({ from: "Booking.com <noreply@booking.com>", subject, bodyText: CANCELLED_BODY }))
  })
  it("refuse un autre expéditeur, même déguisé", () => {
    for (const f of ["", "x@gmail.com", "noreply@booking.com.evil.test", "noreply@fakebooking.com", "noreply@booking.com <x@evil.test>"]) assert.equal(parseBookingCancellation({ from: f, subject, bodyText: CANCELLED_BODY }), null, f)
  })
  it("refuse une demande ou une simple mention d'annulation", () => {
    for (const [s, b] of [
      ["Votre demande", "Nous étudions l'annulation de votre réservation.\nNuméro de réservation : 1234567890"],
      ["Votre réservation est confirmée", "Votre réservation est confirmée. Annulation gratuite jusqu'au 16 décembre 2026.\nNuméro de réservation : 1234567890"],
      ["Vous avez un message de l'établissement Villa annulée", "Votre réservation a été annulée\nNuméro de réservation : 1234567890"],
      ["Votre demande d'annulation : réservation non annulée", "Votre réservation a été annulée ?"],
      ["Vous avez un message de l'établissement EXEMPLE", "Votre réservation a été annulée ?\nNuméro de réservation : 1234567890"],
    ]) assert.equal(parseBookingCancellation({ from, subject: s, bodyText: b }), null, s)
  })
  it("numéro ajouté une seule fois aux notes", () => {
    assert.equal(extractBookingReference("rien"), null)
    assert.equal(notesWithReference(null, CANCELLED_BODY), "Booking n° 1234567890")
    assert.equal(notesWithReference("2 chambres", CANCELLED_BODY), "2 chambres · Booking n° 1234567890")
    assert.equal(notesWithReference("Réservation Booking n° 1234567890", CANCELLED_BODY), "Réservation Booking n° 1234567890")
    assert.equal(notesWithReference("2 chambres", "rien"), "2 chambres")
  })
})
