"use client"

import { useState } from "react"
import { Plus } from "@/components/icons/icones"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog"
import { AbsenceForm } from "./AbsenceForm"

interface Employee { id: string; firstName: string; lastName: string }

export function NouvelleAbsenceDialog({ employees, extraTypes = [], halfDays = false }: { employees: Employee[]; extraTypes?: readonly string[]; halfDays?: boolean }) {
  const [open, setOpen] = useState(false)

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button className="bg-pf-primary hover:bg-pf-primary/90">
          <Plus className="h-4 w-4 mr-2" /> Nouvelle absence
        </Button>
      </DialogTrigger>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Déclarer une absence</DialogTitle>
        </DialogHeader>
        <AbsenceForm employees={employees} extraTypes={extraTypes} halfDays={halfDays} onSuccess={() => setOpen(false)} />
      </DialogContent>
    </Dialog>
  )
}
