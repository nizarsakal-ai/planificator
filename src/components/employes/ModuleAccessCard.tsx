"use client"

import { useState, useTransition } from "react"
import { useRouter } from "next/navigation"
import { Loader2, ShieldCheck } from "@/components/icons/icones"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { updateEmployeeModuleAccess } from "@/lib/actions/employee-access.actions"
import { ModuleAccessChecklist, type ModuleOption } from "@/components/employes/ModuleAccessChecklist"

interface Props {
  employeeId: string
  employeeName: string
  /** Rôle de la fiche : ADMIN a déjà tous les modules pilotés par le rôle. */
  employeeRole: string
  modules: ModuleOption[]
  /** Clés que ce rôle peut recevoir (calcul serveur). */
  togglable: string[]
  initial: string[]
}

/** Fiche employé — accès au tableau de bord, visible du seul SUPER_ADMIN. */
export function ModuleAccessCard({ employeeId, employeeName, employeeRole, modules, togglable, initial }: Props) {
  const router = useRouter()
  const [value, setValue] = useState<string[]>(initial)
  const [saved, setSaved] = useState<string[]>(initial)
  const [pending, startTransition] = useTransition()
  const dirty = value.length !== saved.length || value.some((k) => !saved.includes(k))
  const isAdminProfile = employeeRole === "ADMIN"

  const save = () => startTransition(async () => {
    const result = await updateEmployeeModuleAccess(employeeId, value)
    if ("error" in result) { toast.error(result.error); return }
    setValue(result.keys); setSaved(result.keys)
    toast.success(`Accès de ${employeeName} enregistrés.`)
    router.refresh()
  })

  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="flex items-center gap-2 text-base">
          <ShieldCheck className="h-4 w-4 text-pf-primary-ink" /> Accès au tableau de bord
        </CardTitle>
        <p className="text-sm text-slate-500">
          {isAdminProfile
            ? `${employeeName} est administrateur : tous les modules lui sont déjà ouverts. Seules les habilitations particulières se cochent ici.`
            : `Cochez ce que ${employeeName} peut ouvrir, en plus de son espace personnel. L'accès est effectif dès l'enregistrement.`}
        </p>
      </CardHeader>
      <CardContent className="space-y-4">
        <ModuleAccessChecklist modules={modules} value={value} onChange={setValue} disabled={pending} togglable={togglable} idPrefix={`acces-${employeeId}`} />
        <div className="flex items-center justify-end gap-3">
          {dirty && !pending && <span className="text-xs text-amber-700">Modifications non enregistrées</span>}
          <Button type="button" onClick={save} disabled={pending || !dirty} className="bg-pf-primary hover:bg-pf-primary/90">
            {pending ? <><Loader2 className="mr-2 h-4 w-4 animate-spin" /> Enregistrement…</> : "Enregistrer les accès"}
          </Button>
        </div>
      </CardContent>
    </Card>
  )
}
