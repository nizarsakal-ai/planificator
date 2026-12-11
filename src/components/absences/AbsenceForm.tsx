"use client"

import { useForm } from "react-hook-form"
import { zodResolver } from "@hookform/resolvers/zod"
import { toast } from "sonner"
import { Loader2 } from "@/components/icons/icones"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { createAbsenceSchema, type CreateAbsenceInput, appendCreateAbsenceFormData } from "@/lib/validations/absence"
import { createAbsence } from "@/lib/actions/absence.actions"

interface Employee { id: string; firstName: string; lastName: string }

const TYPE_LABELS: Record<string, string> = {
  VACATION: "Congé payé",
  SICK:     "Maladie",
  UNPAID:   "Congé sans solde",
  TRAINING: "Formation",
  OTHER:    "Autre",
}

/** Heures RH, lot 2 : types proposés seulement si la société les a activés (liste passée par la page). */
const EXTRA_TYPE_LABELS: Record<string, string> = { RTT: "RTT", COMP_REST: "Repos compensateur" }

export function AbsenceForm({ employees, onSuccess, extraTypes = [], halfDays = false }: { employees: Employee[]; onSuccess: () => void; extraTypes?: readonly string[]; halfDays?: boolean }) {
  const today = new Date().toISOString().split("T")[0]

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
    reset,
  } = useForm<CreateAbsenceInput>({
    resolver: zodResolver(createAbsenceSchema),
    defaultValues: {
      employeeId: "",
      // type laissé non initialisé → placeholder "" via select
      startDate: today,
      endDate: today,
      reason: undefined,
    },
  })

  const onSubmit = async (data: CreateAbsenceInput) => {
    const fd = new FormData()
    appendCreateAbsenceFormData(fd, data)
    const result = await createAbsence(fd)
    if (result?.error) { toast.error(result.error); return }
    toast.success("Absence enregistrée.")
    reset({
      employeeId: "",
      startDate: today,
      endDate: today,
      reason: undefined,
    })
    onSuccess()
  }

  return (
    <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
      {/* Employé */}
      <div className="space-y-1.5">
        <Label>Employé *</Label>
        <select
          {...register("employeeId")}
          className={`w-full h-9 rounded-md border bg-background px-3 text-sm ${errors.employeeId ? "border-red-400" : "border-input"}`}
        >
          <option value="">-- Sélectionner un employé --</option>
          {employees.map((e) => (
            <option key={e.id} value={e.id}>{e.firstName} {e.lastName}</option>
          ))}
        </select>
        {errors.employeeId && <p className="text-xs text-red-500">{errors.employeeId.message}</p>}
      </div>

      {/* Type */}
      <div className="space-y-1.5">
        <Label>Type d&apos;absence *</Label>
        <select
          {...register("type")}
          className={`w-full h-9 rounded-md border bg-background px-3 text-sm ${errors.type ? "border-red-400" : "border-input"}`}
        >
          <option value="">-- Choisir un type --</option>
          {Object.entries(TYPE_LABELS).map(([val, label]) => (
            <option key={val} value={val}>{label}</option>
          ))}
          {extraTypes.filter((v) => EXTRA_TYPE_LABELS[v]).map((v) => (
            <option key={v} value={v}>{EXTRA_TYPE_LABELS[v]}</option>
          ))}
        </select>
        {errors.type && <p className="text-xs text-red-500">{errors.type.message}</p>}
      </div>

      {/* Dates */}
      <div className="grid grid-cols-2 gap-3">
        <div className="space-y-1.5">
          <Label>Date de début *</Label>
          <Input type="date" {...register("startDate")} className={errors.startDate ? "border-red-400" : ""} />
          {errors.startDate && <p className="text-xs text-red-500">{errors.startDate.message}</p>}
        </div>
        <div className="space-y-1.5">
          <Label>Date de fin *</Label>
          <Input type="date" {...register("endDate")} className={errors.endDate ? "border-red-400" : ""} />
          {errors.endDate && <p className="text-xs text-red-500">{errors.endDate.message}</p>}
        </div>
      </div>

      {/* Heures RH, lot 8 : demi-journées */}
      {halfDays && (
        <fieldset className="space-y-1.5">
          <legend className="text-sm font-medium text-slate-700">Demi-journées (optionnel)</legend>
          <label className="flex items-center gap-2 text-sm text-slate-700"><input type="checkbox" {...register("startsAfternoon")} /> Le premier jour : l&apos;après-midi seulement</label>
          <label className="flex items-center gap-2 text-sm text-slate-700"><input type="checkbox" {...register("endsAtNoon")} /> Le dernier jour : le matin seulement</label>
          {errors.endsAtNoon && <p className="text-xs text-red-500">{errors.endsAtNoon.message}</p>}
        </fieldset>
      )}

      {/* Raison */}
      <div className="space-y-1.5">
        <Label>Motif (optionnel)</Label>
        <Input placeholder="Raison de l'absence..." {...register("reason")} />
      </div>

      <div className="flex justify-end pt-2">
        <Button type="submit" disabled={isSubmitting} className="bg-pf-primary hover:bg-pf-primary/90">
          {isSubmitting ? <><Loader2 className="mr-2 h-4 w-4 animate-spin" />Enregistrement...</> : "Enregistrer"}
        </Button>
      </div>
    </form>
  )
}
