// Heures RH, lot 3 : écran de la tablette de pointage partagée. Page PUBLIQUE (aucune session lue) : la seule autorité
// est le jeton de l'appareil, posé dans un cookie httpOnly à l'enregistrement par un responsable. 404 si le lot est éteint.
import type { Metadata } from "next"
import { cookies } from "next/headers"
import { notFound } from "next/navigation"
import { prisma } from "@/lib/prisma"
import { serverNow } from "@/lib/billing/clock"
import { isHrAttendanceEnabled } from "@/lib/hr-hours/hr-attendance-feature-flag"
import { kioskFromToken, kioskRoster } from "@/lib/hr-hours/attendance.service"
import { KIOSK_COOKIE } from "@/lib/hr-hours/kiosk-cookie"
import { KioskPad } from "@/components/hr-hours/KioskPad"

export const metadata: Metadata = { title: "Pointage", robots: { index: false, follow: false } }
export const dynamic = "force-dynamic"

export default async function KioskPage() {
  if (!isHrAttendanceEnabled()) notFound()
  const kiosk = await kioskFromToken(prisma, (await cookies()).get(KIOSK_COOKIE)?.value, serverNow())
  if (!kiosk) {
    return (
      <main className="mx-auto flex min-h-dvh max-w-md flex-col justify-center gap-3 p-6 text-center">
        <h1 className="text-xl font-semibold text-slate-900">Tablette non enregistrée</h1>
        <p className="text-sm text-slate-600">
          Cet appareil n&apos;est pas reconnu comme tablette de pointage. Un responsable doit l&apos;enregistrer depuis
          « Planning horaire », onglet « Tablettes », en étant connecté sur cet appareil.
        </p>
        <a href="/login" className="text-sm font-medium text-pf-primary-ink underline">Se connecter</a>
      </main>
    )
  }
  const roster = await kioskRoster(prisma, kiosk.companyId)
  return (
    <main className="mx-auto flex min-h-dvh max-w-3xl flex-col gap-4 p-4 sm:p-6">
      <header className="flex flex-wrap items-baseline justify-between gap-2">
        <h1 className="text-2xl font-semibold text-slate-900">Pointage</h1>
        <p className="text-sm text-slate-500">{kiosk.name}</p>
      </header>
      <KioskPad roster={roster} />
    </main>
  )
}
