"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"
import { toast } from "sonner"
import { Loader2, Save } from "@/components/icons/icones"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { updateHousingPlace } from "@/lib/actions/carnet-logements.actions"
import { HOUSING_PLACE_KINDS, HOUSING_PLACE_KIND_LABELS } from "@/lib/validations/housing-place"

export interface HousingPlaceFormValues {
  id: string
  name: string | null
  kind: (typeof HOUSING_PLACE_KINDS)[number]
  address: string
  city: string | null
  zipCode: string | null
  beds: number | null
  bedrooms: number | null
  truckParking: boolean | null
  kitchen: boolean | null
  wifi: boolean | null
  nightlyPriceCents: number | null
  bookingUrl: string | null
  hostName: string | null
  hostPhone: string | null
  hostEmail: string | null
  supplierId: string | null
  rating: number | null
  ratingComment: string | null
  notes: string | null
}

const selectClass = "flex h-10 w-full rounded-md border border-input bg-white px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
const triValue = (v: boolean | null) => (v === null ? "" : v ? "yes" : "no")

function TriSelect({ name, label, value }: { name: string; label: string; value: boolean | null }) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={name}>{label}</Label>
      <select id={name} name={name} defaultValue={triValue(value)} className={selectClass}>
        <option value="">Non précisé</option>
        <option value="yes">Oui</option>
        <option value="no">Non</option>
      </select>
    </div>
  )
}

export function HousingPlaceForm({ place, suppliers }: { place: HousingPlaceFormValues; suppliers: { id: string; name: string }[] }) {
  const router = useRouter()
  const [saving, setSaving] = useState(false)

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    setSaving(true)
    const result = await updateHousingPlace(place.id, new FormData(e.currentTarget))
    setSaving(false)
    if (result?.error) toast.error(result.error)
    else { toast.success("Fiche enregistrée."); router.refresh() }
  }

  const v = (x: string | number | null) => (x === null ? "" : String(x))

  return (
    <form onSubmit={onSubmit} className="space-y-5">
      <fieldset className="space-y-3">
        <legend className="text-sm font-semibold text-slate-700 mb-1">Le lieu</legend>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="name">Nom (hôtel, résidence…)</Label>
            <Input id="name" name="name" defaultValue={v(place.name)} maxLength={160} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="kind">Type</Label>
            <select id="kind" name="kind" defaultValue={place.kind} className={selectClass}>
              {HOUSING_PLACE_KINDS.map((k) => <option key={k} value={k}>{HOUSING_PLACE_KIND_LABELS[k]}</option>)}
            </select>
          </div>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="address">Adresse</Label>
          <Input id="address" name="address" defaultValue={place.address} required maxLength={300} />
        </div>
        <div className="grid gap-3 grid-cols-[8rem_minmax(0,1fr)]">
          <div className="space-y-1.5">
            <Label htmlFor="zipCode">Code postal</Label>
            <Input id="zipCode" name="zipCode" defaultValue={v(place.zipCode)} maxLength={10} inputMode="numeric" />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="city">Ville</Label>
            <Input id="city" name="city" defaultValue={v(place.city)} maxLength={120} />
          </div>
        </div>
      </fieldset>

      <fieldset className="space-y-3">
        <legend className="text-sm font-semibold text-slate-700 mb-1">Confort et prix</legend>
        <div className="grid gap-3 grid-cols-2 sm:grid-cols-3">
          <div className="space-y-1.5">
            <Label htmlFor="beds">Couchages</Label>
            <Input id="beds" name="beds" type="number" min={0} max={500} defaultValue={v(place.beds)} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="bedrooms">Chambres</Label>
            <Input id="bedrooms" name="bedrooms" type="number" min={0} max={200} defaultValue={v(place.bedrooms)} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="nightlyPrice">Prix par nuit (€)</Label>
            <Input
              id="nightlyPrice"
              name="nightlyPrice"
              inputMode="decimal"
              defaultValue={place.nightlyPriceCents === null ? "" : (place.nightlyPriceCents / 100).toString().replace(".", ",")}
            />
          </div>
          <TriSelect name="truckParking" label="Parking utilitaire" value={place.truckParking} />
          <TriSelect name="kitchen" label="Cuisine" value={place.kitchen} />
          <TriSelect name="wifi" label="Wi-Fi" value={place.wifi} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="bookingUrl">Lien Booking ou site du logement</Label>
          <Input id="bookingUrl" name="bookingUrl" type="url" placeholder="https://…" defaultValue={v(place.bookingUrl)} maxLength={500} />
        </div>
      </fieldset>

      <fieldset className="space-y-3">
        <legend className="text-sm font-semibold text-slate-700 mb-1">Loueur</legend>
        <div className="grid gap-3 sm:grid-cols-3">
          <div className="space-y-1.5">
            <Label htmlFor="hostName">Nom</Label>
            <Input id="hostName" name="hostName" defaultValue={v(place.hostName)} maxLength={160} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="hostPhone">Téléphone</Label>
            <Input id="hostPhone" name="hostPhone" type="tel" defaultValue={v(place.hostPhone)} maxLength={40} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="hostEmail">E-mail</Label>
            <Input id="hostEmail" name="hostEmail" type="email" defaultValue={v(place.hostEmail)} maxLength={200} />
          </div>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="supplierId">Fournisseur (pour les factures)</Label>
          <select id="supplierId" name="supplierId" defaultValue={v(place.supplierId)} className={selectClass}>
            <option value="">Aucun</option>
            {suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        </div>
      </fieldset>

      <fieldset className="space-y-3">
        <legend className="text-sm font-semibold text-slate-700 mb-1">Avis de l&apos;équipe</legend>
        <div className="space-y-1.5">
          <Label htmlFor="rating">Note</Label>
          <select id="rating" name="rating" defaultValue={v(place.rating)} className={selectClass}>
            <option value="">Pas encore noté</option>
            {[5, 4, 3, 2, 1].map((n) => <option key={n} value={n}>{"★".repeat(n)} ({n}/5)</option>)}
          </select>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="ratingComment">Commentaire</Label>
          <Textarea id="ratingComment" name="ratingComment" rows={2} defaultValue={v(place.ratingComment)} maxLength={1000} placeholder="Propre, calme, loin du chantier…" />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="notes">Notes internes</Label>
          <Textarea id="notes" name="notes" rows={2} defaultValue={v(place.notes)} maxLength={2000} />
        </div>
      </fieldset>

      <Button type="submit" disabled={saving}>
        {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />} Enregistrer
      </Button>
    </form>
  )
}
