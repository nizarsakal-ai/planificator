// Pré-remplissage du formulaire de séjour : sans dépendance serveur, utilisable dans le navigateur.

export interface StayPrefill {
  teamId: string
  /** Logement du carnet proposé (vide s'il n'y en a pas). */
  housingPlaceId: string
  startDate: string
  endDate: string
  address: string
  city: string
  zipCode: string
  contactName: string
  contactPhone: string
  notes: string
}

/** Valeur de champ comparable : espaces en trop et majuscules ignorés. */
function normalizeField(value: string | null | undefined): string {
  return (value ?? "").trim().replace(/\s+/g, " ").toLocaleLowerCase("fr")
}

export interface SubmittedPlace {
  address: string
  city: string
  zipCode: string
}

/**
 * Logement du carnet à rattacher au séjour envoyé : celui du pré-remplissage, tant que la rue, la ville
 * et le code postal proposés n'ont pas été changés dans le formulaire (sinon le séjour est à une autre adresse).
 */
export function housingPlaceIdToSubmit(
  prefill: Partial<Pick<StayPrefill, "housingPlaceId" | "address" | "city" | "zipCode">> | undefined,
  submitted: SubmittedPlace,
): string {
  if (!prefill?.housingPlaceId || !prefill.address) return ""
  const same =
    normalizeField(submitted.address) === normalizeField(prefill.address) &&
    normalizeField(submitted.city) === normalizeField(prefill.city) &&
    normalizeField(submitted.zipCode) === normalizeField(prefill.zipCode)
  return same ? prefill.housingPlaceId : ""
}

export interface PrefillPlace {
  id: string
  address: string
  city: string | null
  zipCode: string | null
  hostName: string | null
  hostPhone: string | null
}

/** Formulaire de séjour pré-rempli depuis la fiche d'un logement du carnet (équipe et dates à choisir). */
export function stayPrefillForPlace(place: PrefillPlace): Partial<StayPrefill> {
  return {
    housingPlaceId: place.id,
    address: place.address,
    city: place.city ?? "",
    zipCode: place.zipCode ?? "",
    contactName: place.hostName ?? "",
    contactPhone: place.hostPhone ?? "",
  }
}
