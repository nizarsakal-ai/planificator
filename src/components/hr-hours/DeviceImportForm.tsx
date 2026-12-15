"use client"
// Heures RH, lot 6 : import d'un relevé de pointeuse en deux temps. 1) le fichier est lu par le serveur, qui renvoie un
// aperçu sans rien enregistrer ; 2) la confirmation renvoie les lignes retenues au serveur, qui les recalcule toutes.
import { useActionState } from "react"
import { confirmDeviceImportAction, previewDeviceImportAction, type DeviceImportState } from "@/lib/actions/hr-badge-reader.actions"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"

const INITIAL: DeviceImportState = { step: "initial" }
const TH = "px-3 py-2"
const LABELS = {
  NEW: ["À enregistrer", "bg-emerald-100 text-emerald-800"],
  DUPLICATE: ["Déjà importé", "bg-slate-100 text-slate-600"],
  DOUBLE: ["Double badgeage", "bg-slate-100 text-slate-600"],
  VALIDATED: ["Journée déjà validée", "bg-amber-100 text-amber-800"],
  FUTURE: ["Dans le futur", "bg-red-100 text-red-800"],
  TOO_OLD: ["Trop ancien", "bg-slate-100 text-slate-600"],
  UNKNOWN_BADGE: ["Badge inconnu", "bg-red-100 text-red-800"],
} as const
type Counts = Record<keyof typeof LABELS, number>
const frDay = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}`
const plural = (n: number, one: string, many: string) => `${n} ${n > 1 ? many : one}`

function Summary({ counts, done }: { counts: Counts; done: boolean }) {
  const ignored = (Object.keys(LABELS) as (keyof typeof LABELS)[]).filter((k) => k !== "NEW" && counts[k] > 0)
  return (
    <ul className="flex flex-wrap gap-2 text-xs">
      <li className={`rounded-full px-2 py-0.5 font-medium ${LABELS.NEW[1]}`}>{done ? plural(counts.NEW, "badgeage enregistré", "badgeages enregistrés") : plural(counts.NEW, "badgeage à enregistrer", "badgeages à enregistrer")}</li>
      {ignored.map((k) => <li key={k} className={`rounded-full px-2 py-0.5 font-medium ${LABELS[k][1]}`}>{LABELS[k][0]} : {counts[k]}</li>)}
    </ul>
  )
}
function Lines({ sample, total, done }: { sample: Extract<DeviceImportState, { step: "preview" }>["sample"]; total: number; done: boolean }) {
  return (
    <div className="relative overflow-x-auto">
      <table className="w-full min-w-[720px] text-sm">
        <caption className="px-4 py-2 text-left text-xs text-slate-500">{sample.length < total ? `Les ${sample.length} premières lignes sur ${total}, celles qui posent question d'abord.` : `${plural(total, "ligne", "lignes")}.`}</caption>
        <thead className="bg-slate-50 text-left text-xs uppercase text-slate-500">
          <tr><th scope="col" className={TH}>Ligne</th><th scope="col" className={TH}>Badge</th><th scope="col" className={TH}>Salarié</th><th scope="col" className={TH}>Date</th><th scope="col" className={TH}>Heure</th><th scope="col" className={TH}>Sens</th><th scope="col" className={TH}>{done ? "Résultat" : "Contrôle"}</th></tr>
        </thead>
        <tbody>
          {sample.map((l) => (
            <tr key={l.line} className="border-t align-top">
              <td className={`${TH} tabular-nums text-slate-500`}>{l.line}</td>
              <td className={`${TH} tabular-nums`}>{l.badge}</td>
              <td className={`${TH} max-w-[14rem] break-words font-medium text-slate-900`}>{l.employee ?? "—"}</td>
              <td className={`${TH} whitespace-nowrap tabular-nums text-slate-600`}>{frDay(l.day)}</td>
              <td className={`${TH} tabular-nums text-slate-600`}>{l.time}</td>
              <td className={`${TH} text-slate-600`}>{l.direction === "IN" ? "Arrivée" : l.direction === "OUT" ? "Départ" : "—"}{l.workDay && l.workDay !== l.day ? <span className="block text-xs text-slate-500">journée du {frDay(l.workDay)}</span> : null}</td>
              <td className={TH}><span className={`inline-block rounded-full px-2 py-0.5 text-xs font-medium ${LABELS[l.status][1]}`}>{l.status === "NEW" && done ? "Enregistré" : LABELS[l.status][0]}</span></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

export function DeviceImportForm() {
  const [preview, sendFile, reading] = useActionState(previewDeviceImportAction, INITIAL)
  const [result, confirm, saving] = useActionState(confirmDeviceImportAction, INITIAL)
  const done = result.step === "done"
  return (
    <div className="space-y-4">
      <Card><CardContent className="space-y-3 p-4">
        <h2 className="text-sm font-semibold text-slate-900">2. Importer un relevé</h2>
        <p className="text-xs text-slate-500">
          Une ligne par badgeage : le numéro de badge, puis la date et l&apos;heure (2026-03-06 08:57:44 ou 06/03/2026 08:57). Les autres colonnes sont ignorées.
          L&apos;heure est celle affichée par l&apos;appareil. L&apos;arrivée et le départ sont déduits de l&apos;ordre des badgeages, comme sur la tablette.
        </p>
        <form action={sendFile} className="flex flex-wrap items-end gap-3">
          <label className="grid min-w-0 flex-1 grid-cols-1 gap-1 text-sm font-medium text-slate-700">Fichier de la pointeuse (.dat, .txt ou .csv, 5000 lignes et 1 Mo au plus)
            <input name="file" type="file" required accept=".dat,.txt,.csv,text/plain,text/csv" className="block w-full min-w-0 rounded-md border border-slate-300 bg-white p-2 text-sm" />
          </label>
          <Button type="submit" disabled={reading || saving}>{reading ? "Lecture…" : "Lire le fichier"}</Button>
        </form>
        {preview.step === "error" && <p role="alert" className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">{preview.message}</p>}
      </CardContent></Card>

      {preview.step === "preview" && !done && (
        <Card><CardContent className="space-y-3 p-0">
          <div className="space-y-2 px-4 pt-4">
            <h2 className="text-sm font-semibold text-slate-900">3. Vérifier puis enregistrer</h2>
            <p className="text-sm text-slate-600">{plural(preview.total, "ligne lue", "lignes lues")}. Rien n&apos;est encore enregistré.</p>
            <Summary counts={preview.counts} done={false} />
            {preview.rejectedTotal > 0 && (
              <details className="text-sm text-slate-600">
                <summary className="cursor-pointer text-amber-800">{plural(preview.rejectedTotal, "ligne illisible, laissée de côté", "lignes illisibles, laissées de côté")}</summary>
                <ul className="mt-1 list-disc pl-5 text-xs">{preview.rejected.map((r) => <li key={r.line}>Ligne {r.line} : {r.reason}</li>)}</ul>
              </details>
            )}
          </div>
          <Lines sample={preview.sample} total={preview.total} done={false} />
          <form action={confirm} className="flex flex-wrap items-center justify-between gap-3 px-4 pb-4">
            <input type="hidden" name="payload" value={preview.payload} />
            <p className="text-xs text-slate-500">Un badgeage enregistré par erreur s&apos;annule ensuite, avec un motif, dans « Présences ».</p>
            <Button type="submit" disabled={preview.counts.NEW === 0 || saving || reading}>{saving ? "Enregistrement…" : `Enregistrer ${plural(preview.counts.NEW, "badgeage", "badgeages")}`}</Button>
          </form>
          {result.step === "error" && <p role="alert" className="mx-4 mb-4 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">{result.message}</p>}
        </CardContent></Card>
      )}

      {result.step === "done" && (
        <Card><CardContent className="space-y-3 p-0">
          <div className="space-y-2 px-4 pt-4">
            <h2 className="text-sm font-semibold text-slate-900">Résultat</h2>
            <p role="status" className="rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-900">{plural(result.counts.NEW, "badgeage enregistré", "badgeages enregistrés")} sur {plural(result.total, "ligne", "lignes")}.</p>
            <Summary counts={result.counts} done />
          </div>
          <Lines sample={result.sample} total={result.total} done />
          <p className="px-4 pb-4 text-sm text-slate-600">Les journées sont à contrôler puis à valider dans <a href="/planning-horaire/presences" className="text-pf-primary-ink underline">Présences</a>.</p>
        </CardContent></Card>
      )}
    </div>
  )
}
