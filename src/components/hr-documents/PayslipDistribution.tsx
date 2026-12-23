"use client"
/**
 * Dossier salarié, lot 3 (19/12/2026) : distribution des bulletins de paie à partir d'UN seul PDF (export du logiciel de
 * paie ou du comptable). Le fichier est découpé page par page dans le navigateur ; chaque page passe par la lecture
 * automatique existante (salarié et mois proposés), on vérifie le tableau, puis « Distribuer » enchaîne pour chaque page
 * les mêmes appels que l'écran Documents RH : dépôt, vérification, publication, puis un seul e-mail par salarié.
 * Rien n'est publié sans la case « J'ai vérifié ».
 */
import { useState } from "react"
import { callJson, documentPeriod } from "./space-client"

type Employee = { id: string; firstName: string; lastName: string; draft?: boolean }
type Proposal = { period: { value: string } | null; proposedEmployeeId: string | null }
type Row = { page: number; file: File; employeeId: string; period: string; state: "todo" | "done" | "error"; message?: string }
const json = (body: unknown) => ({ method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
const label = (period: string) => {
  const [y, m] = period.split("-").map(Number)
  return y && m ? new Intl.DateTimeFormat("fr-FR", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(Date.UTC(y, m - 1, 1))) : period
}

export function PayslipDistribution() {
  const [open, setOpen] = useState(false)
  const [employees, setEmployees] = useState<Employee[]>([])
  const [rows, setRows] = useState<Row[]>([])
  const [busy, setBusy] = useState(false), [checked, setChecked] = useState(false)
  const [status, setStatus] = useState(""), [error, setError] = useState("")

  const read = async (file: File) => {
    setBusy(true); setError(""); setStatus("Découpage du fichier…"); setRows([]); setChecked(false)
    try {
      const [{ PDFDocument }, list] = await Promise.all([import("pdf-lib"), callJson<{ employees: Employee[] }>("/api/hr-documents/employees")])
      const people = list.employees.filter((e) => !e.draft)
      setEmployees(people)
      const source = await PDFDocument.load(await file.arrayBuffer())
      const count = source.getPageCount()
      if (count > 60) throw new Error("60 pages au maximum par fichier.")
      const out: Row[] = []
      for (let i = 0; i < count; i++) {
        setStatus(`Lecture de la page ${i + 1} sur ${count}…`)
        const single = await PDFDocument.create()
        const [page] = await single.copyPages(source, [i])
        single.addPage(page)
        const bytes = await single.save()
        const pageFile = new File([new Uint8Array(bytes)], `bulletin-page-${i + 1}.pdf`, { type: "application/pdf" })
        const form = new FormData(); form.set("file", pageFile)
        let proposal: Proposal | null = null
        try { proposal = (await callJson<{ proposal: Proposal }>("/api/hr-documents/recognize", { method: "POST", body: form })).proposal } catch { proposal = null }
        const employeeId = proposal?.proposedEmployeeId && people.some((p) => p.id === proposal!.proposedEmployeeId) ? proposal.proposedEmployeeId : ""
        out.push({ page: i + 1, file: pageFile, employeeId, period: documentPeriod(proposal?.period?.value), state: "todo" })
        setRows([...out])
      }
      setStatus(`${count} page(s) lue(s). Vérifiez le salarié et le mois de chaque bulletin.`)
    } catch (e) { setError(e instanceof Error ? e.message : "Lecture impossible."); setStatus("") } finally { setBusy(false) }
  }

  const update = (page: number, patch: Partial<Row>) => setRows((old) => old.map((r) => (r.page === page ? { ...r, ...patch } : r)))

  const distribute = async () => {
    setBusy(true); setError(""); let done = 0, failed = 0
    const published: string[] = []
    for (const r of rows) {
      if (r.state === "done" || !r.employeeId) continue
      try {
        const title = `Bulletin de paie — ${label(r.period)}`.slice(0, 120)
        const form = new FormData()
        form.set("employeeId", r.employeeId); form.set("category", "PAYSLIP"); form.set("period", r.period); form.set("title", title)
        form.set("key", crypto.randomUUID()); form.set("file", r.file)
        const imported = (await callJson<{ document: { id: string; version: number } }>("/api/hr-documents", { method: "POST", body: form })).document
        const reviewed = (await callJson<{ document: { version: number } }>(`/api/hr-documents/${imported.id}/review`, json({
          employeeId: r.employeeId, category: "PAYSLIP", period: r.period, title, key: crypto.randomUUID(), expectedVersion: imported.version,
        }))).document
        await callJson(`/api/hr-documents/${imported.id}/publish`, json({ expectedVersion: reviewed.version, key: crypto.randomUUID(), notify: false }))
        published.push(imported.id)
        update(r.page, { state: "done", message: undefined }); done++
      } catch (e) {
        update(r.page, { state: "error", message: e instanceof Error ? e.message : "Échec" }); failed++
      }
    }
    // Un seul e-mail par salarié, même s'il reçoit plusieurs bulletins.
    let mail = ""
    if (published.length) {
      try {
        const { notification } = await callJson<{ notification: { status: string; emails: number; unknown: number } }>("/api/hr-documents/notices", json({ documentIds: published }))
        mail = notification.status === "DISABLED" ? " Aucun e-mail envoyé (e-mails RH éteints)."
          : ` ${notification.emails} salarié(s) prévenu(s) par e-mail.${notification.unknown ? ` ${notification.unknown} e-mail(s) non confirmé(s).` : ""}`
      } catch { mail = " Les bulletins sont publiés, mais les e-mails n'ont pas pu partir." }
    }
    setStatus(`${done} bulletin(s) distribué(s)${failed ? `, ${failed} en échec (relancez « Distribuer »)` : ""}.${mail}`)
    setBusy(false)
  }

  const ready = rows.filter((r) => r.state !== "done" && r.employeeId).length
  const missing = rows.filter((r) => r.state !== "done" && !r.employeeId).length
  if (!open) return (
    <button type="button" onClick={() => setOpen(true)} className="rounded-lg border border-pf-primary/40 px-4 py-2 text-sm font-medium text-pf-primary-ink hover:bg-pf-primary-soft">
      Distribuer les bulletins de paie
    </button>
  )
  return (
    <section className="space-y-3 rounded-xl border bg-white p-4" aria-label="Distribuer les bulletins de paie">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-semibold text-slate-900">Distribuer les bulletins de paie</h2>
        <button type="button" className="text-sm text-slate-500 underline" onClick={() => { setOpen(false); setRows([]); setStatus(""); setError("") }}>Fermer</button>
      </div>
      <p className="text-sm text-slate-600">Déposez le PDF du mois avec tous les bulletins : il est découpé page par page, chaque page est attribuée à un salarié. Vous vérifiez, puis vous distribuez : chacun reçoit le sien et un e-mail.</p>
      <input type="file" accept="application/pdf,.pdf" disabled={busy} onChange={(e) => { const f = e.target.files?.[0]; if (f) void read(f) }} className="block text-sm" />
      {status && <p role="status" className="text-sm text-slate-700">{status}</p>}
      {error && <p role="alert" className="rounded-lg bg-red-50 p-2 text-sm text-red-800">{error}</p>}
      {rows.length > 0 && (
        <table className="w-full text-sm">
          <thead><tr className="text-left text-xs text-slate-500"><th className="py-1">Page</th><th>Salarié</th><th>Mois</th><th>État</th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.page} className="border-t">
                <td className="py-1.5">{r.page}</td>
                <td>
                  <select aria-label={`Salarié de la page ${r.page}`} value={r.employeeId} disabled={busy || r.state === "done"} onChange={(e) => update(r.page, { employeeId: e.target.value })}
                    className={`w-full rounded border p-1 ${r.employeeId ? "border-slate-300" : "border-red-300 bg-red-50"}`}>
                    <option value="">À choisir</option>
                    {employees.map((p) => <option key={p.id} value={p.id}>{p.lastName} {p.firstName}</option>)}
                  </select>
                </td>
                <td><input type="month" aria-label={`Mois de la page ${r.page}`} value={r.period} disabled={busy || r.state === "done"} onChange={(e) => update(r.page, { period: e.target.value })} className="rounded border border-slate-300 p-1" /></td>
                <td className="text-xs">{r.state === "done" ? "Distribué" : r.state === "error" ? <span className="text-red-700">{r.message}</span> : r.employeeId ? "Prêt" : "Salarié à choisir"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {rows.length > 0 && ready > 0 && (
        <div className="space-y-2">
          <label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={checked} onChange={(e) => setChecked(e.target.checked)} className="mt-1" />J&apos;ai vérifié le salarié et le mois de chaque bulletin.</label>
          <button type="button" disabled={busy || !checked} onClick={() => void distribute()} className="rounded-lg bg-pf-primary px-4 py-2 text-sm font-medium text-white hover:bg-pf-primary/90 disabled:opacity-50">
            {busy ? "Distribution…" : `Distribuer ${ready} bulletin(s)`}
          </button>
          {missing > 0 && <p className="text-xs text-slate-500">{missing} page(s) sans salarié ne seront pas distribuées.</p>}
        </div>
      )}
    </section>
  )
}
