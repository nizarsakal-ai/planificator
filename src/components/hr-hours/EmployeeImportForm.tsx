"use client"
// Heures RH, lot 5 : import des salariés en deux temps. 1) le fichier est lu par le serveur, qui renvoie un aperçu ligne à
// ligne sans rien créer ; 2) la confirmation renvoie ces lignes au serveur, qui les recontrôle toutes avant de créer.
import { useActionState } from "react"
import { confirmEmployeeImportAction, previewEmployeeImportAction, type ImportState } from "@/lib/actions/hr-import.actions"
import { CONTRACT_TYPE_LABEL } from "@/lib/hr-hours/hr-hours.core"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"

const INITIAL: ImportState = { step: "initial" }
const TH = "px-3 py-2"
const STATUS = { CREATED: ["Créé", "bg-emerald-100 text-emerald-800"], SKIPPED: ["Ignoré", "bg-slate-100 text-slate-600"], FAILED: ["Refusé", "bg-red-100 text-red-800"] } as const

export function EmployeeImportForm() {
  const [preview, sendFile, reading] = useActionState(previewEmployeeImportAction, INITIAL)
  const [result, confirm, creating] = useActionState(confirmEmployeeImportAction, INITIAL)
  const done = result.step === "done"
  return (
    <div className="space-y-4">
      <Card><CardContent className="space-y-3 p-4">
        <h2 className="text-sm font-semibold text-slate-900">1. Choisir le fichier</h2>
        <form action={sendFile} className="flex flex-wrap items-end gap-3">
          <label className="grid min-w-0 flex-1 grid-cols-1 gap-1 text-sm font-medium text-slate-700">Classeur Excel (.xlsx, 200 salariés et 1 Mo au plus)
            <input name="file" type="file" required accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" className="block w-full min-w-0 rounded-md border border-slate-300 bg-white p-2 text-sm" />
          </label>
          <Button type="submit" disabled={reading || creating}>{reading ? "Lecture…" : "Lire le fichier"}</Button>
        </form>
        {preview.step === "error" && <p role="alert" className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">{preview.message}</p>}
      </CardContent></Card>

      {preview.step === "preview" && !done && (
        <Card><CardContent className="space-y-3 p-0">
          <div className="space-y-1 px-4 pt-4">
            <h2 className="text-sm font-semibold text-slate-900">2. Vérifier puis créer</h2>
            <p className="text-sm text-slate-600">{preview.rows.length} ligne{preview.rows.length > 1 ? "s" : ""} lue{preview.rows.length > 1 ? "s" : ""} : {preview.ready} à créer, {preview.rows.length - preview.ready} ignorée{preview.rows.length - preview.ready > 1 ? "s" : ""}. Rien n&apos;est encore créé.</p>
          </div>
          <div className="relative overflow-x-auto">
            <table className="w-full min-w-[1080px] text-sm">
              <caption className="sr-only">Aperçu des lignes du fichier</caption>
              <thead className="bg-slate-50 text-left text-xs uppercase text-slate-500">
                <tr><th scope="col" className={TH}>Ligne</th><th scope="col" className={TH}>Nom</th><th scope="col" className={TH}>Prénom</th><th scope="col" className={TH}>E-mail</th><th scope="col" className={TH}>Poste</th><th scope="col" className={TH}>Embauche</th><th scope="col" className={TH}>Contrat</th><th scope="col" className={TH}>Équipe</th><th scope="col" className={TH}>Contrôle</th></tr>
              </thead>
              <tbody>
                {preview.rows.map((r) => (
                  <tr key={r.line} className="border-t align-top">
                    <td className={`${TH} tabular-nums text-slate-500`}>{r.line}</td>
                    <td className={`${TH} max-w-[12rem] break-words font-medium text-slate-900`}>{r.lastName || "—"}</td>
                    <td className={`${TH} max-w-[12rem] break-words`}>{r.firstName || "—"}</td>
                    <td className={`${TH} max-w-[18rem] break-words`}>{r.email || "—"}</td>
                    <td className={`${TH} max-w-[12rem] break-words text-slate-600`}>{r.jobTitle || "—"}</td>
                    <td className={`${TH} tabular-nums text-slate-600`}>{r.hiredAt ? `${r.hiredAt.slice(8, 10)}/${r.hiredAt.slice(5, 7)}/${r.hiredAt.slice(0, 4)}` : "—"}</td>
                    <td className={`${TH} text-slate-600`}>{r.contractType ? `${CONTRACT_TYPE_LABEL[r.contractType]} · ${r.weeklyHours} h` : "—"}</td>
                    <td className={`${TH} max-w-[12rem] break-words text-slate-600`}>{r.team ? `${r.team}${r.teamLead ? " (chef)" : ""}` : "—"}</td>
                    <td className={TH}>
                      {r.errors.length > 0 ? <span className="text-red-800">{r.errors.join(" ; ")}</span>
                        : r.known ? <span className="text-slate-600">Déjà dans l&apos;entreprise : ignoré</span>
                        : <span className="text-emerald-800">Prêt{r.teamNote ? <span className="block text-xs text-slate-600">{r.teamNote}</span> : null}</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <form action={confirm} className="flex flex-wrap items-center justify-between gap-3 px-4 pb-4">
            <input type="hidden" name="payload" value={JSON.stringify(preview.rows.filter((r) => r.errors.length === 0 && !r.known).map(({ line, firstName, lastName, email, jobTitle, phone, hiredAt, contractType, weeklyHours, contractEnd, hourlyRate, team, teamLead }) => ({ line, firstName, lastName, email, jobTitle, phone, hiredAt, contractType, weeklyHours, contractEnd, hourlyRate, team, teamLead })))} />
            <p className="text-xs text-slate-500">Aucun e-mail n&apos;est envoyé aux salariés. Donnez-leur ensuite l&apos;accès depuis « Employés ».</p>
            <Button type="submit" disabled={preview.ready === 0 || creating || reading}>{creating ? "Création…" : `Créer ${preview.ready} salarié${preview.ready > 1 ? "s" : ""}`}</Button>
          </form>
          {result.step === "error" && <p role="alert" className="mx-4 mb-4 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">{result.message}</p>}
        </CardContent></Card>
      )}

      {result.step === "done" && (
        <Card><CardContent className="space-y-3 p-4">
          <h2 className="text-sm font-semibold text-slate-900">Résultat</h2>
          <p role="status" className="rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-900">{result.created} salarié{result.created > 1 ? "s" : ""} créé{result.created > 1 ? "s" : ""} sur {result.outcomes.length} ligne{result.outcomes.length > 1 ? "s" : ""}.</p>
          <ul className="divide-y divide-slate-100 rounded-md border border-slate-200 text-sm">
            {result.outcomes.map((o) => (
              <li key={o.line} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                <span className="min-w-0 break-words">Ligne {o.line} · {o.email || "—"}{o.status !== "CREATED" || o.message.includes("équipe") ? <span className="block break-words text-xs text-slate-600">{o.message}</span> : null}</span>
                <span className={`inline-block rounded-full px-2 py-0.5 text-xs font-medium ${STATUS[o.status][1]}`}>{STATUS[o.status][0]}</span>
              </li>
            ))}
          </ul>
          <p className="text-sm text-slate-600">Les fiches sont dans <a href="/employes" className="text-pf-primary-ink underline">Employés</a>. Pour qu&apos;un salarié puisse se connecter, ouvrez sa fiche et renvoyez-lui l&apos;e-mail d&apos;accès.</p>
        </CardContent></Card>
      )}
    </div>
  )
}
