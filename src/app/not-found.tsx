import Link from "next/link"
import { Button } from "@/components/ui/button"
import { PlanificatorMark } from "@/components/brand/PlanificatorLogo"

export default function NotFound() {
  return (
    <div className="min-h-screen bg-slate-50 flex items-center justify-center p-4">
      <div className="text-center space-y-6 max-w-md">
        <PlanificatorMark className="mx-auto h-16 w-16" />
        <div>
          <h1 className="text-6xl font-bold text-slate-200">404</h1>
          <h2 className="text-xl font-semibold text-slate-800 mt-2">Page introuvable</h2>
          <p className="text-slate-500 text-sm mt-2">
            La page que vous cherchez n&apos;existe pas ou a été déplacée.
          </p>
        </div>
        <Link href="/dashboard">
          <Button className="bg-pf-primary hover:bg-pf-primary/90">
            Retour au dashboard
          </Button>
        </Link>
      </div>
    </div>
  )
}
