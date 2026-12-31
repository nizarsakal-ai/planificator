import Link from "next/link"
import { ArrowRight, ChevronRight } from "@/components/icons/icones"
import { Card } from "@/components/ui/card"
import { getDashboardProspection } from "@/lib/prospection/prospection-dashboard.repository"
import {
  KIND_SHORT_LABELS,
  KIND_TAB_SLUGS,
  awardedAgoLabel,
  collectedAtLabel,
  isNewOpportunity,
  isSoonDeadline,
} from "@/lib/prospection/prospection-dashboard"
import { BAND_LABELS, SOURCE_ATTRIBUTION, deadlineLabel, departmentsLabel, sentenceCase } from "@/lib/prospection/prospection-ui"
import type { ProspectBand, ProspectKind, ProspectSource } from "@/lib/prospection/prospection.types"

const KIND_ROWS: ReadonlyArray<{ kind: ProspectKind; label: string }> = [
  { kind: "TENDER", label: "appels d'offres" },
  { kind: "AWARD", label: "sous-traitances" },
  { kind: "EVENT", label: "au calendrier" },
]

const KIND_CHIP: Readonly<Record<ProspectKind, string>> = {
  TENDER: "bg-pf-plan-soft text-pf-plan",
  AWARD: "bg-pf-doc-soft text-pf-doc",
  EVENT: "bg-pf-hotel-soft text-pf-hotel",
}

const BAND_PILL: Readonly<Record<ProspectBand, string>> = {
  A_TRAITER: "bg-pf-accent-soft text-pf-accent-ink",
  A_VERIFIER: "bg-pf-hotel-soft text-pf-hotel",
  MASQUE: "bg-pf-bg2 text-pf-muted",
}

function ScoreRing({ score }: { score: number }) {
  const r = 19
  const c = 2 * Math.PI * r
  const color = score >= 70 ? "#16a34a" : score >= 50 ? "#f59e0b" : "#94a3b8"
  return (
    <div className="relative grid h-11 w-11 shrink-0 place-items-center text-[13px] font-extrabold text-pf-ink" aria-label={`Score ${score} sur 100`}>
      <svg viewBox="0 0 44 44" className="absolute inset-0 -rotate-90" aria-hidden>
        <circle cx="22" cy="22" r={r} fill="none" stroke="rgb(var(--pf-line))" strokeWidth="4" />
        <circle cx="22" cy="22" r={r} fill="none" stroke={color} strokeWidth="4" strokeLinecap="round" strokeDasharray={`${(score / 100) * c} ${c}`} />
      </svg>
      {score}
    </div>
  )
}

function fmtDay(date: Date) {
  return new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "short", year: "numeric", timeZone: "Europe/Paris" }).format(date)
}

/**
 * Bloc « Opportunités prospection » (veille V1) — composant serveur, lecture seule.
 * Rendu uniquement quand la page a vérifié `isProspectionNavVisible` (drapeau serveur + SUPER_ADMIN + société).
 */
export async function ProspectionBlock({ companyId }: { companyId: string }) {
  const now = new Date()
  const { counts, top, newSince24h, lastCollectedAt } = await getDashboardProspection(companyId, now)
  const sources = [...new Set(top.map((o) => o.source as ProspectSource))]

  return (
    <Card className="overflow-hidden rounded-lg border-pf-line bg-pf-card text-pf-ink">
      <div className="flex min-h-[52px] flex-wrap items-center justify-between gap-x-5 gap-y-2 border-b border-pf-line px-4 py-2.5">
        <div>
          <h2 className="text-[15px] font-bold text-pf-ink">Opportunités prospection</h2>
          <p className="mt-0.5 text-xs text-pf-muted">
            {newSince24h} nouvelle{newSince24h > 1 ? "s" : ""} piste{newSince24h > 1 ? "s" : ""} depuis hier · {collectedAtLabel(lastCollectedAt, now)}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
          {KIND_ROWS.map(({ kind, label }) => (
            <Link
              key={kind}
              href={`/opportunites?onglet=${KIND_TAB_SLUGS[kind]}`}
              className="rounded-sm text-[12.5px] text-pf-muted outline-none hover:underline focus-visible:ring-2 focus-visible:ring-pf-primary/60"
            >
              <b className="font-bold text-pf-ink tabular-nums">{counts[kind]}</b> {label}
            </Link>
          ))}
        </div>
      </div>

        <div className="p-1.5 md:p-2">
          {top.length === 0 ? (
            <p className="px-3 py-8 text-center text-sm text-pf-muted">
              Aucune piste ouverte pour l&apos;instant. La veille collecte les sources chaque matin.
            </p>
          ) : (
            top.map((o) => {
              const kind = o.kind as ProspectKind
              const departments = o.departmentCodes.length > 0 ? departmentsLabel(o.departmentCodes) : null
              const who = kind === "AWARD" && o.winners.length > 0 ? `Titulaire : ${o.winners.slice(0, 2).join(", ")}` : o.organization
              const due =
                kind === "TENDER" ? deadlineLabel(o.deadlineAt, now) ?? "Date limite non publiée"
                  : kind === "AWARD" ? awardedAgoLabel(o.publishedAt, now)
                    : o.eventPeriod ?? (o.eventStartAt ? `Le ${fmtDay(o.eventStartAt)}` : null)
              const soon = kind === "TENDER" && isSoonDeadline(o.deadlineAt, now)
              return (
                <Link
                  key={o.id}
                  href={`/opportunites?onglet=${KIND_TAB_SLUGS[kind]}`}
                  className="flex items-start gap-3 border-pf-line px-2 py-3 outline-none transition-colors hover:bg-pf-bg2 focus-visible:ring-2 focus-visible:ring-pf-primary/60 md:items-center md:gap-3.5 md:px-3 [&+&]:border-t"
                >
                  <ScoreRing score={o.score} />
                  <div className="min-w-0 flex-1">
                    <p className="text-[13.5px] font-semibold text-pf-ink md:truncate">{sentenceCase(o.title)}</p>
                    <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-pf-muted">
                      <span className={`rounded-md px-1.5 py-0.5 text-[10.5px] font-bold  ${KIND_CHIP[kind]}`}>
                        {KIND_SHORT_LABELS[kind]}
                      </span>
                      {who && <span>{who}</span>}
                      {departments && <span>{departments === "Île-de-France" ? departments : `Dép. ${departments}`}</span>}
                      {due && <span className={`font-semibold ${soon ? "text-pf-hotel" : "text-pf-ink"}`}>{due}</span>}
                      {isNewOpportunity(o.firstSeenAt, now) && (
                        <span className="rounded-full bg-pf-primary-soft px-2 py-0.5 text-[11px] font-semibold text-pf-primary-ink">Nouveau</span>
                      )}
                    </div>
                  </div>
                  <span className={`hidden shrink-0 rounded-full px-2.5 py-1 text-[11.5px] font-semibold md:inline ${BAND_PILL[o.band as ProspectBand] ?? BAND_PILL.MASQUE}`}>
                    {BAND_LABELS[o.band as ProspectBand] ?? o.band}
                  </span>
                  <ChevronRight className="hidden h-4 w-4 shrink-0 text-pf-muted md:block" />
                </Link>
              )
            })
          )}
        </div>

      <div className="flex flex-col-reverse items-start justify-between gap-2 border-t border-pf-line px-4 py-3 md:flex-row md:items-center md:px-5">
        <p className="text-[11.5px] text-pf-muted">
          Sources : {sources.length > 0 ? sources.map((s) => SOURCE_ATTRIBUTION[s]).join(" · ") : "données publiques, Licence Ouverte 2.0"}.
          Rien n&apos;est envoyé automatiquement.
        </p>
        <Link
          href="/opportunites"
          className="inline-flex shrink-0 items-center gap-1.5 rounded-md text-[12.5px] font-semibold text-pf-primary-ink outline-none hover:underline focus-visible:ring-2 focus-visible:ring-pf-primary/60"
        >
          Voir toutes les opportunités <ArrowRight className="h-3.5 w-3.5" />
        </Link>
      </div>
    </Card>
  )
}
