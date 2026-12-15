"use client"

import { MODULE_CATEGORIES, type ModuleCategoryId } from "@/lib/access/module-catalog"

export interface ModuleOption {
  key: string
  label: string
  hint: string
  category: ModuleCategoryId
}

interface Props {
  /** Modules proposés (catalogue filtré côté serveur : disponibles pour la société). */
  modules: ModuleOption[]
  value: string[]
  onChange: (next: string[]) => void
  disabled?: boolean
  /** Clés que le rôle de la fiche peut recevoir ; les autres sont affichées cochées et verrouillées (accès complet du rôle). */
  togglable?: string[]
  idPrefix?: string
}

/** Liste préenregistrée des accès : une case par module du tableau de bord, regroupée comme le menu. */
export function ModuleAccessChecklist({ modules, value, onChange, disabled, togglable, idPrefix = "acces" }: Props) {
  const selected = new Set(value)
  const canToggle = (key: string) => !togglable || togglable.includes(key)
  const toggle = (key: string, checked: boolean) => {
    const next = new Set(selected)
    if (checked) next.add(key); else next.delete(key)
    onChange(modules.map((m) => m.key).filter((k) => next.has(k)))
  }
  const toggleMany = (keys: string[], checked: boolean) => {
    const next = new Set(selected)
    keys.forEach((k) => { if (checked) next.add(k); else next.delete(k) })
    onChange(modules.map((m) => m.key).filter((k) => next.has(k)))
  }

  return (
    <div className="space-y-4">
      {MODULE_CATEGORIES.map((category) => {
        const items = modules.filter((m) => m.category === category.id)
        if (items.length === 0) return null
        const free = items.filter((m) => canToggle(m.key)).map((m) => m.key)
        const allChecked = free.length > 0 && free.every((k) => selected.has(k))
        return (
          <fieldset key={category.id} className="rounded-xl border border-pf-line p-3">
            <legend className="px-1 text-sm font-semibold text-pf-ink">{category.label}</legend>
            {free.length > 1 && (
              <button
                type="button"
                disabled={disabled}
                onClick={() => toggleMany(free, !allChecked)}
                className="mb-2 text-xs font-medium text-pf-primary-ink underline-offset-2 hover:underline disabled:opacity-50"
              >
                {allChecked ? "Tout décocher" : "Tout cocher"}
              </button>
            )}
            <ul className="grid grid-cols-1 gap-x-4 gap-y-2 sm:grid-cols-2">
              {items.map((m) => {
                const locked = !canToggle(m.key)
                const id = `${idPrefix}-${m.key}`
                return (
                  <li key={m.key} className="flex items-start gap-2">
                    <input
                      id={id}
                      type="checkbox"
                      className="mt-0.5 h-4 w-4 shrink-0 rounded border-slate-300 accent-pf-primary"
                      checked={locked || selected.has(m.key)}
                      disabled={disabled || locked}
                      onChange={(event) => toggle(m.key, event.target.checked)}
                    />
                    <label htmlFor={id} className="min-w-0 cursor-pointer text-sm leading-tight text-pf-ink">
                      {m.label}
                      <span className="block text-xs text-slate-500">{m.hint}</span>
                    </label>
                  </li>
                )
              })}
            </ul>
          </fieldset>
        )
      })}
    </div>
  )
}
