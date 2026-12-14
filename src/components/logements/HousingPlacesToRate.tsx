"use client"

import Link from "next/link"
import { useState, useTransition } from "react"
import { toast } from "sonner"
import { rateHousingPlace } from "@/lib/actions/carnet-logements.actions"
import type { PlaceToRate } from "@/lib/housing/housing-to-rate"

const dayFormat = new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "short", timeZone: "UTC" })

function StarPicker({ place, onRated }: { place: PlaceToRate; onRated: (id: string) => void }) {
  const [hover, setHover] = useState(0)
  const [pending, startTransition] = useTransition()
  function rate(value: number) {
    startTransition(async () => {
      const res = await rateHousingPlace(place.id, value)
      if ("error" in res && res.error) { toast.error(res.error); return }
      toast.success(`Noté ${value} sur 5.`)
      onRated(place.id)
    })
  }
  return (
    <div className="flex" onMouseLeave={() => setHover(0)} role="group" aria-label={`Noter ${place.label}`}>
      {[1, 2, 3, 4, 5].map((v) => (
        <button
          key={v}
          type="button"
          disabled={pending}
          onMouseEnter={() => setHover(v)}
          onFocus={() => setHover(v)}
          onClick={() => rate(v)}
          aria-label={`${v} sur 5`}
          className={`px-0.5 text-xl leading-none transition-colors disabled:opacity-50 ${v <= hover ? "text-amber-500" : "text-slate-300 hover:text-amber-400"}`}
        >
          ★
        </button>
      ))}
    </div>
  )
}

/** Lieux du carnet où une équipe vient de dormir, à noter en un clic. */
export function HousingPlacesToRate({ places }: { places: PlaceToRate[] }) {
  const [rated, setRated] = useState<string[]>([])
  const left = places.filter((p) => !rated.includes(p.id))
  if (left.length === 0) return null
  return (
    <section className="rounded-xl border border-amber-200 bg-amber-50 p-4">
      <h2 className="text-sm font-semibold text-amber-900">
        {left.length} logement{left.length > 1 ? "s" : ""} à noter
      </h2>
      <p className="mt-0.5 text-xs text-amber-800/80">
        Les équipes y ont dormi récemment. La note aide à choisir le prochain logement dans le carnet.
      </p>
      <ul className="mt-3 divide-y divide-amber-200/70">
        {left.map((p) => (
          <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
            <div className="min-w-0 text-sm text-amber-950">
              <Link href={`/logements/carnet/${p.id}`} className="font-semibold hover:underline">{p.label}</Link>
              <span className="text-amber-900/80">
                {p.city ? ` · ${p.city}` : ""} · parti le {dayFormat.format(new Date(`${p.lastEnd}T00:00:00Z`))}
                {p.lastTeam ? ` · ${p.lastTeam}` : ""}
              </span>
            </div>
            <StarPicker place={p} onRated={(id) => setRated((r) => [...r, id])} />
          </li>
        ))}
      </ul>
    </section>
  )
}
