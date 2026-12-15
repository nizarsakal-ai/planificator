"use client"

/**
 * Graphiques du tableau de bord financier (recharts, déjà utilisé par l'accueil). Montants reçus en EUROS pour
 * l'AFFICHAGE uniquement : tous les calculs sont faits côté serveur en centimes. Chaque graphique est doublé d'une
 * légende et de montants écrits en clair à côté (lisible sans le graphique).
 */
import { Bar, BarChart, CartesianGrid, Legend, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts"

import { FINANCE_COLORS } from "@/components/dashboard/finance/finance-colors"

const euro = new Intl.NumberFormat("fr-FR", { style: "currency", currency: "EUR", maximumFractionDigits: 2 })
const compact = (v: number) => (Math.abs(v) >= 1000 ? `${(v / 1000).toLocaleString("fr-FR", { maximumFractionDigits: 1 })} k€` : `${Math.round(v)} €`)

export interface RevenueBar { label: string; paid: number; upcoming: number; overdue: number; unknown: number }

/** Revenus par période : barres empilées payé / à venir / en retard / à vérifier. */
export function RevenueBars({ data, height = 260 }: { data: RevenueBar[]; height?: number }) {
  const hasUnknown = data.some((d) => d.unknown > 0)
  return (
    <div style={{ height }}>
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} margin={{ top: 8, right: 4, left: 4, bottom: 0 }}>
          <CartesianGrid vertical={false} stroke="#e4e8ef" />
          <XAxis dataKey="label" tickLine={false} axisLine={false} tick={{ fontSize: 11, fill: "#64748b" }} />
          <YAxis tickFormatter={compact} tickLine={false} axisLine={false} width={56} tick={{ fontSize: 11, fill: "#64748b" }} />
          <Tooltip formatter={(v) => euro.format(Number(v))} cursor={{ fill: "rgba(80,98,230,0.06)" }} />
          <Legend iconType="circle" wrapperStyle={{ fontSize: 12 }} />
          <Bar dataKey="paid" name="Payé" stackId="r" fill={FINANCE_COLORS.paid} />
          <Bar dataKey="upcoming" name="À venir" stackId="r" fill={FINANCE_COLORS.upcoming} />
          <Bar dataKey="overdue" name="En retard" stackId="r" fill={FINANCE_COLORS.overdue} />
          {hasUnknown && <Bar dataKey="unknown" name="À vérifier" stackId="r" fill={FINANCE_COLORS.unknown} />}
        </BarChart>
      </ResponsiveContainer>
    </div>
  )
}

export interface PieSlice { name: string; value: number; color: string }

/** Camembert des parts (payé / à venir / en retard / à vérifier, ou statuts des devis). */
export function SharePie({ data, emptyLabel, unit, height = 240 }: { data: PieSlice[]; emptyLabel: string; unit: "euro" | "count"; height?: number }) {
  // Couleur portée par le champ `fill` de chaque donnée (lue par le secteur et par la légende).
  const slices = data.filter((d) => d.value > 0).map((d) => ({ ...d, fill: d.color }))
  if (slices.length === 0) {
    return <div className="flex items-center justify-center text-sm text-pf-muted" style={{ height }}>{emptyLabel}</div>
  }
  return (
    <div style={{ height }}>
      <ResponsiveContainer width="100%" height="100%">
        <PieChart>
          <Pie data={slices} dataKey="value" nameKey="name" innerRadius="45%" outerRadius="80%" paddingAngle={2} stroke="none" />
          <Tooltip formatter={(v) => (unit === "euro" ? euro.format(Number(v)) : String(v))} />
          <Legend iconType="circle" wrapperStyle={{ fontSize: 12 }} />
        </PieChart>
      </ResponsiveContainer>
    </div>
  )
}

export interface QuoteBar { label: string; total: number; pending: number; accepted: number; refused: number; expired: number }

/** Devis par période, empilés (le total figure dans le sous-titre) : envoyés en attente, acceptés, refusés, expirés (nombres). */
export function QuoteBars({ data, height = 260 }: { data: QuoteBar[]; height?: number }) {
  return (
    <div style={{ height }}>
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} margin={{ top: 8, right: 4, left: 4, bottom: 0 }}>
          <CartesianGrid vertical={false} stroke="#e4e8ef" />
          <XAxis dataKey="label" tickLine={false} axisLine={false} tick={{ fontSize: 11, fill: "#64748b" }} />
          <YAxis allowDecimals={false} tickLine={false} axisLine={false} width={28} tick={{ fontSize: 11, fill: "#64748b" }} />
          <Tooltip cursor={{ fill: "rgba(80,98,230,0.06)" }} />
          <Legend iconType="circle" wrapperStyle={{ fontSize: 12 }} />
          <Bar dataKey="pending" name="En attente" stackId="q" fill={FINANCE_COLORS.pending} />
          <Bar dataKey="accepted" name="Acceptés" stackId="q" fill={FINANCE_COLORS.accepted} />
          <Bar dataKey="refused" name="Refusés" stackId="q" fill={FINANCE_COLORS.refused} />
          <Bar dataKey="expired" name="Expirés" stackId="q" fill={FINANCE_COLORS.expired} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  )
}
