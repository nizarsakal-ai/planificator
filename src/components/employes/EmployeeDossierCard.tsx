import Link from "next/link"
import { Card, CardContent } from "@/components/ui/card"
import type { Dossier, Piece } from "@/lib/hr-documents/dossier.core"
import { DocumentExpiryField } from "./DocumentExpiryField"
import { RequestPieceButton } from "./RequestPieceButton"

const fmt = (iso: string) => new Intl.DateTimeFormat("fr-FR", { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "UTC" }).format(new Date(`${iso}T00:00:00Z`))

const STYLE: Record<Piece["status"], string> = {
  OK: "bg-green-100 text-green-800",
  NO_DATE: "bg-slate-100 text-slate-600",
  EXPIRING: "bg-amber-100 text-amber-800",
  EXPIRED: "bg-red-100 text-red-700",
  MISSING: "bg-red-100 text-red-700",
}

function statusText(p: Piece): string {
  switch (p.status) {
    case "MISSING": return "Manquant"
    case "EXPIRED": return `Expiré le ${fmt(p.doc!.expiresAt!)}`
    case "EXPIRING": return p.daysLeft === 0 ? "Expire aujourd'hui" : `Expire dans ${p.daysLeft} j`
    case "NO_DATE": return "Date de fin à saisir"
    default: return p.doc?.expiresAt ? `Valable jusqu'au ${fmt(p.doc.expiresAt)}` : p.doc?.status === "PUBLISHED" ? "Reçu" : "Reçu · à vérifier"
  }
}

/** Dossier du salarié : pièces attendues, ce qui manque, ce qui expire. Les dates se saisissent ici, la relance suit. */
export function EmployeeDossierCard({ dossier, addHref, canEdit, request }: {
  dossier: Dossier; addHref?: string; canEdit: boolean
  /** Demande de pièce au salarié : possible si l'espace privé est ouvert ; demandes encore ouvertes par libellé. */
  request?: { employeeId: string; open: Record<string, string> }
}) {
  const required = dossier.pieces.filter((p) => p.required)
  const tracked = dossier.pieces.filter((p) => !p.required)
  const pct = dossier.required ? Math.round((dossier.received / dossier.required) * 100) : 100
  const row = (p: Piece) => {
    // Une nouvelle pièce non datée passe devant : le champ de date porte sur elle, jamais sur l'ancienne.
    const dated = p.renewal ?? p.doc
    return (
    <li key={p.key} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
      <span className="text-sm text-slate-800">
        {p.label}{p.doc && <span className="ml-1.5 text-xs text-slate-400">· {p.doc.title}</span>}
        {p.renewal && <span className="mt-0.5 block text-xs font-medium text-amber-800">Nouvelle pièce reçue : {p.renewal.title}{canEdit && " — saisissez sa date de fin"}</span>}
      </span>
      <span className="flex items-center gap-2">
        {canEdit && dated && p.expires && <DocumentExpiryField key={dated.id} documentId={dated.id} value={dated.expiresAt} label={p.label} />}
        {request && !p.renewal && (p.status === "MISSING" || p.status === "EXPIRED" || p.status === "EXPIRING") && (request.open[p.label]
          ? <span className="text-xs text-slate-500">Demandé le {fmt(request.open[p.label])}</span>
          : <RequestPieceButton employeeId={request.employeeId} label={p.label} />)}
        <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${STYLE[p.status]}`}>{statusText(p)}</span>
      </span>
    </li>
    )
  }
  return (
    <Card>
      <CardContent className="p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-slate-900">Dossier du salarié</h2>
            <p className="text-xs text-slate-500">Pièces obligatoires selon le poste · {dossier.received} sur {dossier.required}</p>
          </div>
          <div className="flex items-center gap-3">
            <span className="inline-block h-2 w-28 overflow-hidden rounded-full bg-slate-100" aria-hidden="true">
              <span className="block h-full rounded-full bg-pf-primary" style={{ width: `${pct}%` }} />
            </span>
            {addHref && <Link href={addHref} className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50">Ajouter un document</Link>}
          </div>
        </div>
        {dossier.alerts.length > 0 && (
          <p role="status" className="mt-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">{dossier.alerts.join(" · ")}</p>
        )}
        <ul className="mt-2 divide-y divide-slate-100">{required.map(row)}</ul>
        {tracked.length > 0 && (
          <>
            <h3 className="mt-4 text-sm font-semibold text-slate-700">Autres pièces suivies</h3>
            <ul className="divide-y divide-slate-100">{tracked.map(row)}</ul>
          </>
        )}
      </CardContent>
    </Card>
  )
}
