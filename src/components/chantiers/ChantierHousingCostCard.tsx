import Link from "next/link"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { BedDouble } from "@/components/icons/icones"
import { formatCents } from "@/lib/housing/housing-costs"
import type { WorksiteHousingCost } from "@/lib/housing/housing-cost-by-worksite"

/** Coût des logements des équipes pour ce chantier (part de chaque séjour imputée nuit par nuit). */
export function ChantierHousingCostCard({ cost }: { cost: WorksiteHousingCost }) {
  if (cost.stays === 0) return null
  const priced = cost.stays - cost.staysWithoutPrice
  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="text-sm font-semibold text-slate-700 flex items-center gap-2">
          <BedDouble className="h-4 w-4 text-slate-400" />
          Logements des équipes
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-1">
        <p className="text-2xl font-bold tabular-nums text-slate-900">
          {priced > 0 ? formatCents(cost.cents) : "Prix inconnu"}
        </p>
        <p className="text-xs text-slate-500">
          {cost.nights} nuit{cost.nights > 1 ? "s" : ""} · {cost.stays} séjour{cost.stays > 1 ? "s" : ""}
          {cost.staysWithoutPrice > 0 &&
            ` · ${cost.staysWithoutPrice} sans prix, non compté${cost.staysWithoutPrice > 1 ? "s" : ""}`}
        </p>
        <Link href="/logements" className="inline-block pt-1 text-xs font-medium text-slate-600 hover:underline">
          Voir les logements →
        </Link>
      </CardContent>
    </Card>
  )
}
