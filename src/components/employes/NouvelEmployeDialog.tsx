"use client"

import { useState } from "react"
import { Plus } from "@/components/icons/icones"
import { Button } from "@/components/ui/button"
import { EmployeForm } from "./EmployeForm"
import { useRouter } from "next/navigation"
import type { ModuleOption } from "./ModuleAccessChecklist"

export function NouvelEmployeDialog({ accessModules }: { accessModules?: ModuleOption[] }) {
  const [open, setOpen] = useState(false)
  const router = useRouter()

  const handleSuccess = () => {
    setOpen(false)
    router.refresh()
  }

  return (
    <>
      <Button
        onClick={() => setOpen(true)}
        className="bg-pf-primary hover:bg-pf-primary/90 gap-2"
      >
        <Plus className="h-4 w-4" />
        Créer un employé
      </Button>

      {/* Modal simple sans dépendance Radix Dialog */}
      {open && (
        <div className="fixed inset-0 z-50 flex items-center justify-center">
          {/* Overlay */}
          <div
            className="absolute inset-0 bg-black/50"
            onClick={() => setOpen(false)}
          />
          {/* Contenu */}
          <div className={`relative bg-white rounded-2xl shadow-xl w-full ${accessModules ? "max-w-2xl" : "max-w-lg"} mx-4 p-6 z-10 max-h-[92vh] overflow-y-auto`}>
            <div className="mb-5">
              <h2 className="text-lg font-semibold text-slate-900">
                Nouvel employé
              </h2>
              <p className="text-sm text-slate-500 mt-1">
                Remplissez les informations de l'employé.
              </p>
            </div>
            <EmployeForm onSuccess={handleSuccess} accessModules={accessModules} />
            <button
              onClick={() => setOpen(false)}
              className="absolute top-4 right-4 text-slate-400 hover:text-slate-600 text-xl leading-none"
            >
              ×
            </button>
          </div>
        </div>
      )}
    </>
  )
}
