"use client"
// Heures RH, lot 3 : pointage du salarié connecté, à plusieurs allers-retours dans la journée (pause déjeuner, coupure).
// Le serveur décide du sens ; cet écran ne fait que relever la position et montrer les badgeages du jour.
import { useState } from "react"
import { useRouter } from "next/navigation"
import { toast } from "sonner"
import { Loader2, LogIn, LogOut, MapPin, Navigation } from "lucide-react"
import { Button } from "@/components/ui/button"
import { punchFromPhoneAction } from "@/lib/actions/hr-attendance.actions"

interface Props {
  next: "IN" | "OUT"
  punches: { time: string; direction: "IN" | "OUT"; source: "PHONE" | "KIOSK" | "MANUAL" | "DEVICE" }[]
  worked: string
  validated: boolean
  worksites: { id: string; name: string }[]
}
const SOURCE = { PHONE: "Téléphone", KIOSK: "Tablette", MANUAL: "Saisie du responsable", DEVICE: "Pointeuse" } as const

function getPosition(): Promise<GeolocationPosition> {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) { reject(new Error("unsupported")); return }
    navigator.geolocation.getCurrentPosition(resolve, reject, { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 })
  })
}

export function PunchWidget({ next, punches, worked, validated, worksites }: Props) {
  const router = useRouter()
  const [loading, setLoading] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const [worksiteId, setWorksiteId] = useState("")
  const arriving = next === "IN"

  async function punch() {
    setLoading(true)
    setProblem(null)
    try {
      let pos: GeolocationPosition
      try { pos = await getPosition() } catch (err) {
        const msg = typeof GeolocationPositionError !== "undefined" && err instanceof GeolocationPositionError && err.code === 1
          ? "Accès à la localisation refusé. Autorisez-la dans les réglages de votre téléphone."
          : "Position introuvable. Réessayez."
        setProblem(msg); return
      }
      const r = await punchFromPhoneAction(pos.coords.latitude, pos.coords.longitude, arriving && worksiteId ? worksiteId : undefined)
      if (!r.ok) { setProblem(r.error); return }
      toast.success(r.message)
      router.refresh()
    } catch {
      const msg = "Connexion impossible. Réessayez."
      setProblem(msg)
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="space-y-4">
      {punches.length > 0 && (
        <ul className="divide-y divide-slate-100 rounded-xl border border-slate-100 text-sm">
          {punches.map((p, i) => (
            <li key={i} className="flex items-center gap-3 px-3 py-2">
              {p.direction === "IN" ? <LogIn className="h-4 w-4 text-green-600" aria-hidden /> : <LogOut className="h-4 w-4 text-slate-500" aria-hidden />}
              <span className="font-semibold tabular-nums text-slate-900">{p.time}</span>
              <span className="text-slate-700">{p.direction === "IN" ? "Arrivée" : "Départ"}</span>
              <span className="ml-auto text-xs text-slate-500">{SOURCE[p.source]}</span>
            </li>
          ))}
        </ul>
      )}
      {punches.length > 0 && <p className="text-center text-xs text-slate-500">Temps pointé aujourd&apos;hui : <span className="font-semibold text-slate-800">{worked}</span>{!arriving ? " (en cours)" : ""}</p>}

      {validated ? (
        <p className="rounded-xl border border-pf-primary/15 bg-pf-primary-soft p-3 text-center text-sm font-medium text-pf-primary-ink">Votre journée a été validée par votre responsable.</p>
      ) : (
        <>
          {arriving && worksites.length > 0 && (
            <div className="space-y-1.5">
              <label htmlFor="punch-worksite" className="text-xs font-medium text-slate-500">Chantier du jour (facultatif)</label>
              <select id="punch-worksite" value={worksiteId} onChange={(e) => setWorksiteId(e.target.value)} className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm">
                <option value="">— Choisir un chantier —</option>
                {worksites.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
              </select>
            </div>
          )}
          <Button onClick={punch} disabled={loading} className={`h-14 w-full gap-2 text-base font-semibold text-white ${arriving ? "bg-green-600 hover:bg-green-700" : "bg-pf-primary hover:bg-pf-primary/90"}`}>
            {loading ? <><Loader2 className="h-5 w-5 animate-spin" /> Localisation…</> : arriving ? <><LogIn className="h-5 w-5" /> Pointer mon arrivée</> : <><LogOut className="h-5 w-5" /> Pointer mon départ</>}
          </Button>
          {problem && (
            <div role="alert" className="flex items-start gap-2 rounded-lg border border-red-100 bg-red-50 p-3">
              <Navigation className="mt-0.5 h-4 w-4 shrink-0 text-red-400" aria-hidden />
              <p className="text-xs text-red-600">{problem}</p>
            </div>
          )}
          <p className="flex items-center justify-center gap-1 text-center text-xs text-slate-400"><MapPin className="h-3 w-3" aria-hidden /> Votre position est enregistrée à chaque badgeage ; votre responsable voit seulement si vous étiez dans la zone du chantier choisi (300 m). Vous pouvez badger plusieurs fois dans la journée.</p>
        </>
      )}
    </div>
  )
}
