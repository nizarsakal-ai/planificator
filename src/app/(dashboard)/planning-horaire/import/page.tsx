// Heures RH, lot 5 : import des salariés depuis Excel. Drapeaux HR_HOURS_ENABLED et HR_COMFORT_ENABLED + ADMIN/SUPER_ADMIN.
// La page ne lit aucune donnée métier : le fichier est contrôlé par les actions serveur, en deux temps (aperçu, création).
import type { Metadata } from "next"
import { PageBanner } from "@/components/layout/PageBanner"
import { hrComfortPageAccess } from "@/lib/hr-hours/access"
import { IMPORT_COLUMNS } from "@/lib/hr-hours/comfort.core"
import { AdminOnlyNotice } from "@/components/stock/AdminOnlyNotice"
import { Card, CardContent } from "@/components/ui/card"
import { HrHoursTabs } from "@/components/hr-hours/HrHoursTabs"
import { EmployeeImportForm } from "@/components/hr-hours/EmployeeImportForm"

export const metadata: Metadata = { title: "Import des salariés" }

export default async function HrEmployeeImportPage() {
  const ctx = await hrComfortPageAccess()
  if (!ctx) return <AdminOnlyNotice />
  return (
    <div className="space-y-4">
      <div className="space-y-3">
        <PageBanner theme="planning" title="Planning horaire" subtitle="Les créneaux de chaque salarié, heure par heure" />
        <HrHoursTabs active="import" />
      </div>
      <Card><CardContent className="space-y-2 p-4 text-sm text-slate-600">
        <h2 className="text-sm font-semibold text-slate-900">Créer plusieurs salariés d&apos;un coup</h2>
        <p>Préparez un classeur Excel dont la première ligne porte les titres des colonnes : {IMPORT_COLUMNS.map((c) => `${c.label}${c.required ? " (obligatoire)" : ""}`).join(", ")}.</p>
        <p><a href="/planning-horaire/import/modele" className="font-medium text-pf-primary-ink underline">Télécharger le modèle Excel</a></p>
        <p className="text-xs text-slate-500">Un salarié déjà présent dans l&apos;entreprise est ignoré, jamais modifié. Si les colonnes du contrat sont remplies (type et heures par semaine), le contrat est créé avec la fiche et commence à la date d&apos;embauche ; sinon il se saisit ensuite dans l&apos;onglet « Contrats ».</p>
        <p className="text-xs text-slate-500">Colonne « Équipe » : le salarié rejoint l&apos;équipe de ce nom si elle existe. Pour créer une équipe, mettez « oui » dans « Chef de l&apos;équipe » sur la ligne de son chef ; les autres lignes du fichier peuvent alors la rejoindre. Le chef d&apos;une équipe existante ne change jamais par import.</p>
      </CardContent></Card>
      <EmployeeImportForm />
    </div>
  )
}
