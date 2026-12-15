// Heures RH, lot 5 : classeur modèle de l'import des salariés (titres des colonnes et une ligne d'exemple fictive).
// Drapeaux HR_HOURS_ENABLED et HR_COMFORT_ENABLED + ADMIN/SUPER_ADMIN. Aucune donnée de la société.
import { NextResponse } from "next/server"
import { hrHoursDenialStatus, resolveHrHoursAccess } from "@/lib/hr-hours/access"
import { isHrComfortEnabled } from "@/lib/hr-hours/hr-comfort-feature-flag"
import { employeeImportTemplate } from "@/lib/hr-hours/employee-import-xlsx"

export const dynamic = "force-dynamic"
const none = (status: number) => new NextResponse(null, { status, headers: { "Cache-Control": "no-store" } })

export async function GET(): Promise<Response> {
  if (!isHrComfortEnabled()) return none(404)
  const access = await resolveHrHoursAccess()
  if (!access.ok) return none(hrHoursDenialStatus(access.reason))
  return new NextResponse(new Uint8Array(await employeeImportTemplate()), {
    status: 200,
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": 'attachment; filename="modele-import-salaries.xlsx"', "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff",
    },
  })
}
