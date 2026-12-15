/**
 * Lot H Planificator V2 : forme canonique et empreinte de l'instantané de pré-paie.
 *
 * Implémentation STRICTEMENT LOCALE au lot H (portage sur 90ae644, 19/11/2026). La version du 05/11 importait
 * `canonicalJson` et `sha256Hex` du lot D (réserves), absent de cette base : la sémantique archivée est reprise à
 * l'identique, pour que l'empreinte d'un instantané reste celle de la version historique. Aucune dépendance aux lots D,
 * F ou G. La forme canonique de la comptabilité (`src/lib/accounting/engine/canonical.ts`) n'est pas réutilisée : elle
 * normalise les chaînes en NFC et relève de la version de chaînage comptable.
 *
 * - Clés d'objet triées (ordre des unités de code), sans espaces ; tableaux dans leur ordre.
 * - Nombres admis : les entiers sûrs, et (heures RH, lot 9) les demis exacts comme 0.5 ou 2.5, pour les demi-journées
 *   d'absence. Un demi s'écrit d'une seule façon (« 2.5 ») et jsonb le rend tel quel : l'empreinte reste stable. Tout
 *   autre décimal reste refusé (jsonb normalise les décimaux : 1.10 → 1.1). Un instantané sans demi-journée garde
 *   exactement la même forme et la même empreinte qu'avant.
 * - `undefined` est refusé (jamais d'omission silencieuse).
 */
import { createHash } from "node:crypto"

export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") {
    if (typeof value === "number" && !Number.isSafeInteger(value) && !Number.isSafeInteger(value * 2)) throw new RangeError("nombre non entier dans l'instantané")
    if (value === undefined) throw new TypeError("valeur indéfinie")
    return JSON.stringify(value)
  }
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`
  const o = value as Record<string, unknown>
  return `{${Object.keys(o).sort().map((k) => `${JSON.stringify(k)}:${canonicalJson(o[k])}`).join(",")}}`
}

export const sha256Hex = (bytes: Uint8Array | string): string => createHash("sha256").update(bytes).digest("hex")
