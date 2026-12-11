/**
 * Scans enchaînés du dépôt de factures fournisseurs : après « Soumettre à validation », la page reste ouverte, le formulaire
 * repart vierge et la personne scanne le document suivant. Cette liste ne vit que dans la page (aucun stockage) : elle rappelle
 * les dépôts de la séance, du plus récent au plus ancien, avec un lien pour corriger.
 */
export interface ScanDeposit { id: string; label: string }
export const SCAN_SESSION_MAX = 20

export function recordScanDeposit(list: readonly ScanDeposit[], id: string, supplierName: string, number: string): ScanDeposit[] {
  const label = [supplierName.trim(), number.trim()].filter(Boolean).join(" — ") || "Facture"
  return [{ id, label }, ...list.filter((d) => d.id !== id)].slice(0, SCAN_SESSION_MAX)
}

/** Date du jour au format des champs date (AAAA-MM-JJ), en heure locale de l'appareil. */
export function todayInputDate(now: Date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, "0")
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
}
