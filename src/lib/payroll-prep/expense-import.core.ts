/**
 * Heures RH, lot 32 : notes de frais validées reprises dans la pré-paie (parcours F09 de la recon : « repris dans
 * l'export »). Reprise sur un bouton du responsable, jamais d'office : chaque note devient une variable « Frais » de la
 * période, que le responsable voit et peut supprimer. Chaque variable porte la référence de sa note pour ne jamais la
 * reprendre deux fois ; une variable supprimée libère la note.
 */
export const MAX_EXPENSE_CENTS = BigInt(1_000_000_000) // 10 000 000,00 €, comme une saisie manuelle
export const AUDIT_EXPENSES_IMPORTED = "Notes de frais validées reprises dans la pré-paie."
export const NOTHING_TO_IMPORT = "Aucune note de frais validée à reprendre pour ce mois."

const CATEGORY_LABEL: Record<string, string> = { TRANSPORT: "Transport", REPAS: "Repas", HEBERGEMENT: "Hébergement", MATERIEL: "Matériel", OTHER: "Autre" }
const REF = /· réf\. ([A-Za-z0-9_-]{1,40})$/

/** Montant de la note (euros, nombre) en centimes ; `null` s'il n'est pas un montant positif plausible. */
export function expenseCents(amount: number): bigint | null {
  if (!Number.isFinite(amount) || amount <= 0) return null
  const c = BigInt(Math.round(amount * 100))
  return c > BigInt(0) && c <= MAX_EXPENSE_CENTS ? c : null
}

/** Libellé de la variable : nature, jour (UTC, date civile) et référence de la note ; 120 caractères au plus. */
export function expenseLabel(r: { id: string; date: Date; category: string }): string {
  const d = r.date.toISOString().slice(0, 10).split("-")
  return `Note de frais · ${CATEGORY_LABEL[r.category] ?? "Autre"} · ${d[2]}/${d[1]} · réf. ${r.id}`.slice(0, 120)
}

/** Références des notes déjà reprises, lues dans les libellés des variables « Frais » de la période. */
export function importedRefs(labels: string[]): Set<string> {
  const out = new Set<string>()
  for (const l of labels) { const m = REF.exec(l); if (m) out.add(m[1]) }
  return out
}

export interface ExpenseCandidate { id: string; employeeId: string; date: Date; category: string; amount: number }
export interface ExpensePlan { rows: { reportId: string; employeeId: string; amountCents: bigint; label: string }[]; totalCents: bigint; invalid: number }

/** Notes à reprendre : validées, pas encore reprises, montant valide (les autres sont comptées à part). */
export function planExpenseImport(candidates: ExpenseCandidate[], already: Set<string>): ExpensePlan {
  const rows: ExpensePlan["rows"] = []
  let total = BigInt(0), invalid = 0
  for (const c of candidates) {
    if (already.has(c.id)) continue
    const cents = expenseCents(c.amount)
    if (cents === null) { invalid++; continue }
    rows.push({ reportId: c.id, employeeId: c.employeeId, amountCents: cents, label: expenseLabel(c) })
    total += cents
  }
  return { rows, totalCents: total, invalid }
}

export function importedMessage(n: number, invalid: number): string {
  if (n === 0) return `Aucune note de frais à reprendre : ${invalid} note(s) validée(s) au montant invalide, à corriger dans les notes de frais.`
  const base = n === 1 ? "1 note de frais reprise en « Frais »." : `${n} notes de frais reprises en « Frais ».`
  return invalid > 0 ? `${base} ${invalid} note(s) au montant invalide laissée(s) de côté.` : base
}
