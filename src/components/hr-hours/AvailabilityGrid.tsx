// Heures RH, lot 5 : plages de disponibilité d'un salarié, rangées par jour, chacune avec son bouton « Retirer ».
import { fmtClock } from "@/lib/hr-hours/hr-hours.core"
import { WEEKDAYS, WEEKDAY_LABEL, type Slot } from "@/lib/hr-hours/comfort.core"
import { FormulaireRetour } from "@/components/crm/RetourFormulaire"
import type { RetourAction } from "@/lib/actions/retour-action"

type Action = (a: RetourAction | FormData, b?: FormData) => Promise<RetourAction>
export const slotLabel = (s: Slot) => `${fmtClock(s.startMinute)} – ${s.endMinute === 1440 ? "24:00" : fmtClock(s.endMinute)}`

export function AvailabilityGrid({ slots, deleteAction, who }: { slots: readonly (Slot & { id: string })[]; deleteAction: Action; who: string }) {
  if (slots.length === 0) return <p className="text-sm text-slate-400">Aucune disponibilité déclarée.</p>
  return (
    <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
      {WEEKDAYS.filter((d) => slots.some((s) => s.weekday === d)).map((d) => (
        <li key={d} className="rounded-md border border-slate-200 bg-white p-2">
          <span className="block text-xs font-semibold uppercase text-slate-500">{WEEKDAY_LABEL[d]}</span>
          <ul className="mt-1 space-y-1">
            {slots.filter((s) => s.weekday === d).map((s) => (
              <li key={s.id} className="flex items-center justify-between gap-2 text-sm">
                <span className="tabular-nums text-slate-900">{slotLabel(s)}</span>
                <FormulaireRetour action={deleteAction}>
                  <input type="hidden" name="availabilityId" value={s.id} />
                  <button type="submit" className="text-xs text-red-700 underline" aria-label={`Retirer la disponibilité de ${who} du ${WEEKDAY_LABEL[d].toLowerCase()} ${slotLabel(s)}`}>Retirer</button>
                </FormulaireRetour>
              </li>
            ))}
          </ul>
        </li>
      ))}
    </ul>
  )
}

/** Champs communs d'une plage : jour, début, fin. */
export function SlotFields({ labelClass, selectClass }: { labelClass: string; selectClass: string }) {
  return (
    <>
      <label className={labelClass}>Jour
        <select name="weekday" required defaultValue="1" className={selectClass}>{WEEKDAYS.map((d) => <option key={d} value={d}>{WEEKDAY_LABEL[d]}</option>)}</select>
      </label>
      <label className={labelClass}>De
        <input name="start" type="time" required defaultValue="08:00" className="h-10 w-full rounded-md border border-slate-300 bg-white px-3 text-sm" />
      </label>
      <label className={labelClass}>À
        <input name="end" type="time" required defaultValue="18:00" className="h-10 w-full rounded-md border border-slate-300 bg-white px-3 text-sm" />
      </label>
    </>
  )
}
