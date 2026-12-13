"use client"

import { useState } from "react"
import { Minus, Plus } from "@/components/icons/icones"
import { cn } from "@/lib/utils"

const chipClass =
  "inline-flex min-h-9 cursor-pointer items-center rounded-full border px-3.5 text-sm font-medium transition-colors " +
  "border-input bg-white text-slate-700 hover:bg-slate-50 " +
  "has-[:checked]:border-pf-primary has-[:checked]:bg-pf-primary has-[:checked]:text-white " +
  "has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring has-[:focus-visible]:ring-offset-1"

/** Liste de choix cliquables (un seul choix), envoyée dans le formulaire sous `name`. */
export function ChoiceChips({
  name,
  label,
  options,
  defaultValue,
}: {
  name: string
  label: string
  options: { value: string; label: string }[]
  defaultValue: string
}) {
  return (
    <fieldset className="space-y-1.5">
      <legend className="text-sm font-medium leading-none">{label}</legend>
      <div className="flex flex-wrap gap-2 pt-1">
        {options.map((o) => (
          <label key={o.value} className={chipClass}>
            <input type="radio" name={name} value={o.value} defaultChecked={o.value === defaultValue} className="sr-only" />
            {o.label}
          </label>
        ))}
      </div>
    </fieldset>
  )
}

/** Oui / Non / Je ne sais pas, en choix cliquables. */
export function YesNoChips({ name, label, value }: { name: string; label: string; value: boolean | null }) {
  return (
    <ChoiceChips
      name={name}
      label={label}
      defaultValue={value === null ? "" : value ? "yes" : "no"}
      options={[
        { value: "yes", label: "Oui" },
        { value: "no", label: "Non" },
        { value: "", label: "Ne sait pas" },
      ]}
    />
  )
}

/** Note en étoiles cliquables ; recliquer sur la note choisie l'efface. */
export function StarPicker({ name, defaultValue }: { name: string; defaultValue: number | null }) {
  const [value, setValue] = useState<number | null>(defaultValue)
  const [hover, setHover] = useState<number | null>(null)
  const shown = hover ?? value ?? 0
  return (
    <fieldset className="space-y-1.5">
      <legend className="text-sm font-medium leading-none">Note</legend>
      <input type="hidden" name={name} value={value ?? ""} />
      <div className="flex items-center gap-1 pt-1" onMouseLeave={() => setHover(null)}>
        {[1, 2, 3, 4, 5].map((n) => (
          <button
            key={n}
            type="button"
            aria-label={`${n} sur 5`}
            aria-pressed={value === n}
            onMouseEnter={() => setHover(n)}
            onClick={() => setValue(value === n ? null : n)}
            className={cn(
              "h-9 w-9 rounded-md text-2xl leading-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
              n <= shown ? "text-amber-500" : "text-slate-300",
            )}
          >
            ★
          </button>
        ))}
        <span className="ml-2 text-sm text-slate-500">{value === null ? "Pas encore noté" : `${value}/5`}</span>
      </div>
    </fieldset>
  )
}

/** Nombre réglable avec − et + (vide = non précisé). */
export function Counter({ name, label, defaultValue, max }: { name: string; label: string; defaultValue: number | null; max: number }) {
  const [value, setValue] = useState<number | null>(defaultValue)
  const btn =
    "inline-flex h-10 w-10 items-center justify-center rounded-md border border-input bg-white text-slate-700 hover:bg-slate-50 disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
  return (
    <div className="space-y-1.5">
      <label htmlFor={name} className="text-sm font-medium leading-none">{label}</label>
      <div className="flex items-center gap-1.5">
        <button type="button" className={btn} aria-label={`${label} : un de moins`} disabled={!value} onClick={() => setValue((cur) => Math.max(0, (cur ?? 0) - 1))}>
          <Minus className="h-4 w-4" />
        </button>
        <input
          id={name}
          name={name}
          inputMode="numeric"
          value={value ?? ""}
          placeholder="—"
          onChange={(e) => {
            const n = parseInt(e.target.value.replace(/\D/g, ""), 10)
            setValue(Number.isFinite(n) ? Math.min(max, n) : null)
          }}
          className="h-10 w-14 rounded-md border border-input bg-white text-center text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        />
        <button type="button" className={btn} aria-label={`${label} : un de plus`} disabled={(value ?? 0) >= max} onClick={() => setValue((cur) => Math.min(max, (cur ?? 0) + 1))}>
          <Plus className="h-4 w-4" />
        </button>
      </div>
    </div>
  )
}
