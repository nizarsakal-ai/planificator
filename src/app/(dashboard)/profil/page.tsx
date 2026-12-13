import { PageBanner } from "@/components/layout/PageBanner"
import type { Metadata } from "next"
import { auth } from "@/auth"
import { redirect } from "next/navigation"
import { prisma } from "@/lib/prisma"
import { ProfilForm } from "@/components/profil/ProfilForm"

import { CompanyLogoCard } from "@/components/parametres/CompanyLogoCard"
import { isManagedLogo } from "@/lib/company-logo"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { LegalLinks } from "@/components/legal/LegalDocumentView"
import { AccountDataCard } from "@/components/profil/AccountDataCard"
import { AiConsentProfileCard } from "@/components/profil/AiConsentProfileCard"
import { hasCompanyAiConsent } from "@/lib/ai/ai-access"

export const metadata: Metadata = { title: "Mon profil" }

export default async function ProfilPage() {
  const session = await auth()
  if (!session?.user) redirect("/login")

  const user = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: { id: true, name: true, email: true, role: true, companyId: true, aiConsentAt: true, aiOptOutAt: true },
  })

  if (!user) redirect("/login")

  const companySettings = user.companyId
    ? await prisma.companySettings.findUnique({ where: { companyId: user.companyId }, select: { aiEnabled: true, aiConsentOnBehalfAt: true, aiConsentOnBehalfVersion: true } })
    : null

  const canManageLogo = ["ADMIN", "SUPER_ADMIN"].includes(session.user.role)
  const company = canManageLogo && session.user.companyId
    ? await prisma.company.findUnique({
        where: { id: session.user.companyId },
        select: { id: true, name: true, logoUrl: true },
      })
    : null

  return (
    <div className="space-y-6">
      <PageBanner theme="profil" title="Mon profil" subtitle="Gérez vos informations personnelles et votre mot de passe" />

      <ProfilForm user={user} />

      {company && (
        <Card>
          <CardHeader>
            <CardTitle>Logo de la société — {company.name}</CardTitle>
            <p className="text-sm text-slate-500">Importez votre fichier pour les devis et factures de cette société.</p>
          </CardHeader>
          <CardContent>
            <CompanyLogoCard key={company.id} companyName={company.name} logoUrl={company.logoUrl} managed={isManagedLogo(company.logoUrl)} />
          </CardContent>
        </Card>
      )}

      <AiConsentProfileCard consented={hasCompanyAiConsent(companySettings) ? !user.aiOptOutAt : Boolean(user.aiConsentAt)} companyAiEnabled={companySettings?.aiEnabled ?? true} companyConsent={hasCompanyAiConsent(companySettings)} />

      {/* Lot 2b juridique : export des données et suppression du compte (le super-admin n'a pas de suppression). */}
      {session.user.role !== "SUPER_ADMIN" && <AccountDataCard />}

      {/* Lot 2a juridique : informations légales accessibles depuis l'application (exigence des stores). */}
      <LegalLinks className="pt-2" />
    </div>
  )
}
