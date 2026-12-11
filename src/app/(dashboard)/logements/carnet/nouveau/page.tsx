import type { Metadata } from "next"
import Link from "next/link"
import { redirect } from "next/navigation"
import { auth } from "@/auth"
import { prisma } from "@/lib/prisma"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { ArrowLeft } from "@/components/icons/icones"
import { EMPTY_HOUSING_PLACE, HousingPlaceForm } from "@/components/logements/HousingPlaceForm"

export const metadata: Metadata = { title: "Ajouter un logement" }

export default async function NewHousingPlacePage() {
  const session = await auth()
  if (!session?.user) redirect("/login")
  if (!["ADMIN", "SUPER_ADMIN"].includes(session.user.role)) redirect("/dashboard")
  const companyId = session.user.companyId!

  const suppliers = await prisma.supplier.findMany({
    where: { companyId, active: true },
    select: { id: true, name: true },
    orderBy: { name: "asc" },
  })

  return (
    <div className="space-y-6">
      <Button asChild variant="outline" size="sm">
        <Link href="/logements/carnet"><ArrowLeft className="h-4 w-4" /> Carnet des logements</Link>
      </Button>

      <div className="space-y-1">
        <h1 className="text-2xl font-bold text-slate-800">Ajouter un logement</h1>
        <p className="text-sm text-slate-500">
          Pour un logement connu hors Booking (gîte, loueur, connaissance…). Les séjours réservés plus tard à cette adresse
          seront rangés automatiquement sur cette fiche.
        </p>
      </div>

      <Card className="max-w-3xl">
        <CardHeader><CardTitle className="text-base">Fiche du logement</CardTitle></CardHeader>
        <CardContent>
          <HousingPlaceForm place={EMPTY_HOUSING_PLACE} suppliers={suppliers} />
        </CardContent>
      </Card>
    </div>
  )
}
