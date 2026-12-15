"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"
import { toast } from "sonner"
import { Loader2, Save } from "@/components/icons/icones"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { ChoiceChips, Counter, StarPicker, YesNoChips } from "@/components/logements/ChoiceChips"
import { createHousingPlace, updateHousingPlace } from "@/lib/actions/carnet-logements.actions"
import { HOUSING_PLACE_KINDS, HOUSING_PLACE_KIND_LABELS } from "@/lib/validations/housing-place"

export interface HousingPlaceFormValues {
  /** null : nouvelle fiche saisie à la main. */
  id: string | null
  name: string | null
  kind: (typeof HOUSING_PLACE_KINDS)[number]
  address: string
  city: string | null
  zipCode: string | null
  beds: number | null
  bedrooms: number | null
  singleBeds: number | null
  doubleBeds: number | null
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

export function HousingPlaceForm({ place, suppliers }: { place: HousingPlaceFormValues; suppliers: { id: string; name: string }[] }) {
  const router = useRouter()
  const [saving, setSaving] = useState(false)

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    setSaving(true)
    const formData = new FormData(e.currentTarget)
    if (place.id === null) {
      const result = await createHousingPlace(formData)
      setSaving(false)
      if ("error" in result) {
        toast.error(result.error)
        if (result.existingId) router.push(`/logements/carnet/${result.existingId}`)
        return
      }
      toast.success("Logement ajouté au carnet.")
      router.push(`/logements/carnet/${result.id}`)
      return
    }
    const result = await updateHousingPlace(place.id, formData)
    setSaving(false)
    if (result?.error) toast.error(result.error)
    else { toast.success("Fiche enregistrée."); router.refresh() }
  }

  const v = (x: string | number | null) => (x === null ? "" : String(x))

  return (
    <form onSubmit={onSubmit} className="space-y-6">
      <fieldset className="space-y-4">
        <legend className="mb-1 text-sm font-semibold text-slate-700">Le lieu</legend>
        <div className="space-y-1.5">
          <Label htmlFor="name">Nom (hôtel, résidence…)</Label>
          <Input id="name" name="name" defaultValue={v(place.name)} maxLength={160} />
        </div>
        <ChoiceChips
          name="kind"
          label="Type"
          defaultValue={place.kind}
          options={HOUSING_PLACE_KINDS.map((k) => ({ value: k, label: HOUSING_PLACE_KIND_LABELS[k] }))}
        />
        <div className="space-y-1.5">
          <Label htmlFor="address">Adresse</Label>
          <Input id="address" name="address" defaultValue={place.address} required maxLength={300} />
        </div>
        <div className="grid grid-cols-[8rem_minmax(0,1fr)] gap-3">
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

      <fieldset className="space-y-4">
        <legend className="mb-1 text-sm font-semibold text-slate-700">Lits et chambres</legend>
        <div className="grid grid-cols-2 gap-4">
          <Counter name="singleBeds" label="Lits séparés" defaultValue={place.singleBeds} max={200} />
          <Counter name="doubleBeds" label="Lits doubles" defaultValue={place.doubleBeds} max={200} />
          <Counter name="bedrooms" label="Chambres" defaultValue={place.bedrooms} max={200} />
          <Counter name="beds" label="Couchages" defaultValue={place.beds} max={500} />
        </div>
        <p className="text-xs text-slate-500">
          Couchages laissé vide : calculé tout seul (lits séparés + 2 par lit double).
        </p>
      </fieldset>

      <fieldset className="space-y-4">
        <legend className="mb-1 text-sm font-semibold text-slate-700">Confort et prix</legend>
        <div className="grid gap-4">
          <YesNoChips name="truckParking" label="Parking utilitaire" value={place.truckParking} />
          <YesNoChips name="kitchen" label="Cuisine" value={place.kitchen} />
          <YesNoChips name="wifi" label="Wi-Fi" value={place.wifi} />
        </div>
        <div className="grid gap-3 sm:grid-cols-[10rem_minmax(0,1fr)]">
          <div className="space-y-1.5">
            <Label htmlFor="nightlyPrice">Prix par nuit (€)</Label>
            <Input
              id="nightlyPrice"
              name="nightlyPrice"
              inputMode="decimal"
              defaultValue={place.nightlyPriceCents === null ? "" : (place.nightlyPriceCents / 100).toString().replace(".", ",")}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="bookingUrl">Lien Booking ou site du logement</Label>
            <Input id="bookingUrl" name="bookingUrl" type="url" placeholder="https://…" defaultValue={v(place.bookingUrl)} maxLength={500} />
          </div>
        </div>
      </fieldset>

      <fieldset className="space-y-3">
        <legend className="mb-1 text-sm font-semibold text-slate-700">Loueur</legend>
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

      <fieldset className="space-y-4">
        <legend className="mb-1 text-sm font-semibold text-slate-700">Avis de l&apos;équipe</legend>
        <StarPicker name="rating" defaultValue={place.rating} />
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
        {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />} {place.id === null ? "Ajouter au carnet" : "Enregistrer"}
      </Button>
    </form>
  )
}

/** Valeurs d'une fiche vide, pour l'ajout manuel. */
export const EMPTY_HOUSING_PLACE: HousingPlaceFormValues = {
  id: null,
  name: null,
  kind: "UNKNOWN",
  address: "",
  city: null,
  zipCode: null,
  beds: null,
  bedrooms: null,
  singleBeds: null,
  doubleBeds: null,
  truckParking: null,
  kitchen: null,
  wifi: null,
  nightlyPriceCents: null,
  bookingUrl: null,
  hostName: null,
  hostPhone: null,
  hostEmail: null,
  supplierId: null,
  rating: null,
  ratingComment: null,
  notes: null,
}
