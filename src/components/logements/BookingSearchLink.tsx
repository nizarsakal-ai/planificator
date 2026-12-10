"use client"

import { useState } from "react"
import { Search } from "@/components/icons/icones"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { buildBookingSearchUrl } from "@/lib/housing/housing-geo"

/**
 * Bouton « Chercher sur Booking » : ouvre une recherche Booking.com déjà remplie dans un nouvel onglet.
 * La réservation et le paiement se font sur Booking ; l'e-mail de confirmation est ensuite lu par Planificator.
 */
export function BookingSearchLink({
  destination,
  checkin,
  checkout,
}: {
  destination: string
  checkin: string | null
  checkout: string | null
}) {
  const [adults, setAdults] = useState(4)
  const [rooms, setRooms] = useState(2)
  const href = buildBookingSearchUrl({
    destination,
    checkin: checkin ? new Date(checkin) : null,
    checkout: checkout ? new Date(checkout) : null,
    adults: Number.isFinite(adults) ? adults : 1,
    rooms: Number.isFinite(rooms) ? rooms : 1,
  })

  return (
    <div className="flex flex-wrap items-end gap-3">
      <div className="space-y-1.5">
        <Label htmlFor="booking-adults">Personnes</Label>
        <Input id="booking-adults" type="number" min={1} max={30} value={adults} onChange={(e) => setAdults(e.target.valueAsNumber)} className="w-24" />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="booking-rooms">Chambres</Label>
        <Input id="booking-rooms" type="number" min={1} max={30} value={rooms} onChange={(e) => setRooms(e.target.valueAsNumber)} className="w-24" />
      </div>
      <a
        href={href}
        target="_blank"
        rel="noopener noreferrer"
        className="inline-flex h-10 items-center gap-2 rounded-md border border-input bg-white px-4 text-sm font-semibold hover:bg-pf-primary-soft focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <Search className="h-4 w-4" /> Chercher sur Booking
      </a>
    </div>
  )
}
