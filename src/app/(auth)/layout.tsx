import type { Metadata } from "next"
import { LegalLinks } from "@/components/legal/LegalDocumentView"

// SEO : connexion, inscription, invitation et réinitialisation ne doivent jamais être indexées (jetons dans les liens).
export const metadata: Metadata = {
  robots: { index: false, follow: false },
}

// Layout des pages d'authentification — pas de sidebar, fond neutre centré
export default function AuthLayout({
  children,
}: {
  children: React.ReactNode
}) {
  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-50 to-slate-100 flex flex-col items-center justify-center gap-6 p-4">
      {children}
      {/* Lot 2a juridique : mentions légales, confidentialité et CGU accessibles avant connexion. */}
      <LegalLinks />
    </div>
  )
}
