import Link from "next/link"
import type { DossierCounters as Counters } from "@/lib/hr-documents/dossier.core"

/** Quatre compteurs en tête de la liste : ce qui demande une action, rien d'autre. */
export function DossierCounters({ counters, toSort }: { counters: Counters; toSort: number }) {
  const tiles = [
    { n: counters.incomplete, label: "Dossiers incomplets", alert: counters.incomplete > 0 },
    { n: counters.expiring, label: "Pièces qui expirent sous 30 jours", alert: counters.expiring > 0 },
    { n: counters.expired, label: "Pièces expirées", alert: counters.expired > 0 },
  ]
  return (
    <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
      {tiles.map((t) => (
        <div key={t.label} className={`rounded-xl border p-3 ${t.alert ? "border-red-200 bg-red-50/60" : "border-slate-200 bg-white"}`}>
          <p className="text-2xl font-bold tabular-nums text-slate-900">{t.n}</p>
          <p className="text-xs text-slate-600">{t.label}</p>
        </div>
      ))}
      <Link href="/rh/documents" className={`rounded-xl border p-3 hover:bg-slate-50 ${toSort > 0 ? "border-amber-200 bg-amber-50/60" : "border-slate-200 bg-white"}`}>
        <p className="text-2xl font-bold tabular-nums text-slate-900">{toSort}</p>
        <p className="text-xs text-slate-600">Documents à vérifier →</p>
      </Link>
    </div>
  )
}
