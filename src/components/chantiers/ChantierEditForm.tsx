"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"
import { toast } from "sonner"
import { Loader2, Save, Pencil, X } from "@/components/icons/icones"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { AddressAutocomplete } from "@/components/ui/address-autocomplete"
import { Label } from "@/components/ui/label"
import { updateChantier } from "@/lib/actions/chantier.actions"
import type { PhotoRecipientRow } from "@/lib/chantiers/photo-recipients"
import { PhotoRecipientsEditor } from "@/components/chantiers/PhotoRecipientsEditor"
import { COORDINATES_MODE_FIELD, COORDINATES_MODE_MANUAL, LATITUDE_FIELD, LONGITUDE_FIELD } from "@/lib/chantiers/worksite-coordinates"

interface Client {
  id: string
  name: string
}

interface Props {
  worksiteId: string
  defaultValues: {
    name:        string
    description: string
    address:     string
    clientId:    string
    startDate:   string
    endDate:     string
    dailyHours:  number
  }
  clients: Client[]
  /** Coordonnées enregistrées (colonnes existantes) : affichées et proposées en mode manuel. */
  coordinates: { latitude: number | null; longitude: number | null }
  /**
   * Destinataires des photos : fournis par la page UNIQUEMENT pour un SUPER_ADMIN (minimisation). Absents ⇒ ni éditeur ni
   * adresse dans le formulaire, donc rien d'envoyé : le serveur conserve la configuration existante.
   */
  photoRecipients?: { rows: PhotoRecipientRow[]; historicSuggestion: string | null }
}

export function ChantierEditForm({ worksiteId, defaultValues, clients, coordinates, photoRecipients }: Props) {
  const router = useRouter()
  const [editing, setEditing] = useState(false)
  const [loading, setLoading] = useState(false)
  // Mode manuel décoché par défaut : sans lui, aucun champ de coordonnées n'est envoyé (règle historique de l'adresse).
  const [manualCoordinates, setManualCoordinates] = useState(false)

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (loading) return
    // Données lues AVANT le passage en chargement (les champs désactivés ne seraient plus envoyés).
    const fd = new FormData(e.currentTarget)
    setLoading(true)
    try {
      const result = await updateChantier(worksiteId, fd)
      if (result?.error) { toast.error(result.error); return }
      toast.success("Chantier mis à jour.")
      setEditing(false)
      router.refresh()
    } catch {
      // Échec réseau ou serveur : la saisie reste affichée pour un nouvel essai.
      toast.error("Enregistrement impossible, réessayez.")
    } finally {
      setLoading(false)
    }
  }

  if (!editing) {
    return (
      <Button
        variant="outline"
        size="sm"
        onClick={() => { setManualCoordinates(false); setEditing(true) }}
        className="h-7 text-xs gap-1.5 text-slate-500"
      >
        <Pencil className="h-3 w-3" />
        Modifier
      </Button>
    )
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-3 mt-2">
      {/* Nom */}
      <div className="space-y-1">
        <Label className="text-xs text-slate-600">Nom *</Label>
        <Input name="name" defaultValue={defaultValues.name} required className="h-8 text-sm" />
      </div>

      {/* Client */}
      <div className="space-y-1">
        <Label className="text-xs text-slate-600">Client *</Label>
        <select
          name="clientId"
          defaultValue={defaultValues.clientId}
          className="w-full h-8 rounded-md border border-input bg-background px-3 text-sm"
          required
        >
          {clients.map((c) => (
            <option key={c.id} value={c.id}>{c.name}</option>
          ))}
        </select>
      </div>

      {/* Destinataires des photos — SUPER_ADMIN uniquement (contrôlé aussi au serveur) */}
      {photoRecipients && <PhotoRecipientsEditor initialRows={photoRecipients.rows} historicSuggestion={photoRecipients.historicSuggestion} disabled={loading} />}

      {/* Adresse */}
      <div className="space-y-1">
        <Label className="text-xs text-slate-600">Adresse</Label>
        <AddressAutocomplete name="address" defaultValue={defaultValues.address} placeholder="Adresse du chantier" aria-label="Adresse du chantier" className="h-8 text-sm" />
      </div>

      {/* Coordonnées — saisie manuelle explicite, sinon calcul depuis l'adresse quand elle change */}
      <div className="space-y-1">
        <p className="text-xs text-slate-500">
          Coordonnées enregistrées : {coordinates.latitude !== null && coordinates.longitude !== null ? `${coordinates.latitude}, ${coordinates.longitude}` : "aucune"}
        </p>
        <label className="flex items-start gap-2 text-xs text-slate-600">
          <input type="checkbox" name={COORDINATES_MODE_FIELD} value={COORDINATES_MODE_MANUAL} checked={manualCoordinates} onChange={(e) => setManualCoordinates(e.target.checked)} />
          <span>Saisir les coordonnées manuellement (sinon elles sont recalculées depuis l'adresse quand celle-ci change)</span>
        </label>
        {manualCoordinates && (
          <div className="grid grid-cols-2 gap-2">
            <div className="space-y-1">
              <Label htmlFor={`worksite-${worksiteId}-latitude`} className="text-xs text-slate-600">Latitude (-90 à 90)</Label>
              <Input id={`worksite-${worksiteId}-latitude`} name={LATITUDE_FIELD} inputMode="decimal" required defaultValue={coordinates.latitude ?? ""} placeholder="Ex. 48,8566" className="h-8 text-sm" />
            </div>
            <div className="space-y-1">
              <Label htmlFor={`worksite-${worksiteId}-longitude`} className="text-xs text-slate-600">Longitude (-180 à 180)</Label>
              <Input id={`worksite-${worksiteId}-longitude`} name={LONGITUDE_FIELD} inputMode="decimal" required defaultValue={coordinates.longitude ?? ""} placeholder="Ex. 2,3522" className="h-8 text-sm" />
            </div>
          </div>
        )}
      </div>

      {/* Dates — optionnelles (NULL/NULL = dates inconnues ; paire partielle refusée côté serveur) */}
      <div className="grid grid-cols-2 gap-2">
        <div className="space-y-1">
          <Label className="text-xs text-slate-600">Début</Label>
          <Input name="startDate" type="date" defaultValue={defaultValues.startDate} className="h-8 text-sm" />
        </div>
        <div className="space-y-1">
          <Label className="text-xs text-slate-600">Fin</Label>
          <Input name="endDate" type="date" defaultValue={defaultValues.endDate} className="h-8 text-sm" />
        </div>
      </div>

      {/* Heures / jour */}
      <div className="space-y-1">
        <Label className="text-xs text-slate-600">Heures / jour</Label>
        <Input name="dailyHours" type="number" min="1" max="24" defaultValue={defaultValues.dailyHours} className="h-8 text-sm" />
      </div>

      {/* Description */}
      <div className="space-y-1">
        <Label className="text-xs text-slate-600">Description / Spécificités</Label>
        <textarea
          name="description"
          defaultValue={defaultValues.description}
          rows={5}
          placeholder="Spécificités du chantier…"
          className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm resize-none"
        />
      </div>

      <div className="flex gap-2 pt-1">
        <Button type="submit" disabled={loading} className="flex-1 h-8 text-sm bg-pf-primary hover:bg-pf-primary/90 text-white">
          {loading
            ? <><Loader2 className="h-3.5 w-3.5 animate-spin mr-1.5" />Sauvegarde…</>
            : <><Save className="h-3.5 w-3.5 mr-1.5" />Enregistrer</>
          }
        </Button>
        <Button type="button" variant="outline" onClick={() => setEditing(false)} className="h-8 text-sm">
          <X className="h-3.5 w-3.5" />
        </Button>
      </div>
    </form>
  )
}
