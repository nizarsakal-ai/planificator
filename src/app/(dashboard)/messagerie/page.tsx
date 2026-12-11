// Heures RH, lot 6 : messagerie interne — mes conversations, écrire à un collègue, créer un groupe (administrateurs).
// Drapeaux HR_HOURS_ENABLED et HR_MESSAGING_ENABLED. La personne est celle de la session (sa fiche salarié active).
import type { Metadata } from "next"
import { PageBanner } from "@/components/layout/PageBanner"
import { prisma } from "@/lib/prisma"
import { hrMessagingPageAccess, resolveHrHoursAccess } from "@/lib/hr-hours/access"
import { chatDirectory, listConversations } from "@/lib/hr-hours/staff-chat.service"
import { createGroupAction, openDirectAction } from "@/lib/actions/hr-messaging.actions"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { SELECT_CLASS, StockFlash } from "@/components/stock/StockFlash"

export const metadata: Metadata = { title: "Messagerie" }
const LABEL = "grid min-w-0 grid-cols-1 gap-1 text-sm font-medium text-slate-700"
const stamp = new Intl.DateTimeFormat("fr-FR", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Europe/Paris" })

export default async function MessagingPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const self = await hrMessagingPageAccess()
  const params = await searchParams
  if (!self) {
    return (
      <div className="space-y-4">
        <PageBanner theme="planning" title="Messagerie" subtitle="Les échanges entre collègues de l'entreprise" />
        <Card><CardContent className="p-6 text-center text-sm text-slate-500">Votre compte n&apos;a pas de fiche salarié active dans cette entreprise : la messagerie n&apos;est pas disponible.</CardContent></Card>
      </div>
    )
  }
  const [conversations, contacts, admin] = await Promise.all([listConversations(prisma, self), chatDirectory(prisma, self), resolveHrHoursAccess()])
  const canCreateGroup = admin.ok && admin.context.companyId === self.companyId
  return (
    <div className="space-y-4">
      <PageBanner theme="planning" title="Messagerie" subtitle="Les échanges entre collègues de l'entreprise" />
      <StockFlash params={params} />

      <Card><CardContent className="p-4">
        <h2 className="mb-3 text-sm font-semibold text-slate-900">Écrire à un collègue</h2>
        {contacts.length === 0 ? <p className="text-sm text-slate-500">Aucun autre salarié actif dans l&apos;entreprise pour le moment.</p> : (
          <form action={openDirectAction} className="grid grid-cols-1 gap-3 sm:grid-cols-[1fr_auto] sm:items-end">
            <label className={LABEL}>Collègue
              <select name="employeeId" required defaultValue="" className={SELECT_CLASS}>
                <option value="" disabled>Choisir…</option>
                {contacts.map((c) => <option key={c.id} value={c.id}>{c.name}{c.jobTitle ? ` — ${c.jobTitle}` : ""}</option>)}
              </select>
            </label>
            <Button type="submit">Ouvrir la conversation</Button>
          </form>
        )}
      </CardContent></Card>

      <Card><CardContent className="p-0">
        <h2 className="px-4 pt-4 text-sm font-semibold text-slate-900">Mes conversations</h2>
        {conversations.length === 0 ? <p className="px-4 py-8 text-center text-sm text-slate-400">Aucune conversation pour le moment.</p> : (
          <ul className="mt-2 divide-y divide-slate-100">
            {conversations.map((c) => (
              <li key={c.id}>
                <a href={`/messagerie/${c.id}`} className="flex items-start justify-between gap-3 px-4 py-3 hover:bg-slate-50 focus-visible:bg-slate-50 focus-visible:outline-none">
                  <span className="min-w-0">
                    <span className={`block break-words text-sm ${c.unread > 0 ? "font-semibold text-slate-900" : "font-medium text-slate-800"}`}>{c.label}{c.group && <span className="ml-2 rounded-full bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-600">Groupe</span>}</span>
                    <span className="block truncate text-sm text-slate-500">{c.lastPreview === null ? "Pas encore de message" : `${c.lastMine ? "Vous : " : ""}${c.lastPreview}`}</span>
                  </span>
                  <span className="flex shrink-0 flex-col items-end gap-1">
                    <span className="whitespace-nowrap text-xs text-slate-500">{stamp.format(c.lastAt)}</span>
                    {c.unread > 0 && <span className="rounded-full bg-pf-primary-ink px-2 py-0.5 text-xs font-semibold text-white">{c.unread > 99 ? "99+" : c.unread}<span className="sr-only"> message{c.unread > 1 ? "s" : ""} non lu{c.unread > 1 ? "s" : ""}</span></span>}
                  </span>
                </a>
              </li>
            ))}
          </ul>
        )}
      </CardContent></Card>

      {canCreateGroup && contacts.length > 0 && (
        <Card><CardContent className="p-4">
          <h2 className="mb-1 text-sm font-semibold text-slate-900">Créer un groupe</h2>
          <p className="mb-3 text-xs text-slate-500">Réservé aux administrateurs. Tous les membres voient tous les messages du groupe ; la liste des membres ne se modifie pas ensuite.</p>
          <form action={createGroupAction} className="space-y-3">
            <label className={LABEL}>Nom du groupe<Input name="title" required maxLength={80} placeholder="Équipe du matin" /></label>
            <fieldset className="min-w-0">
              <legend className="mb-1 text-sm font-medium text-slate-700">Membres</legend>
              <div className="grid max-h-56 grid-cols-1 gap-x-4 gap-y-1 overflow-y-auto rounded-md border border-slate-200 p-3 sm:grid-cols-2 lg:grid-cols-3">
                {contacts.map((c) => (
                  <label key={c.id} className="flex min-w-0 items-center gap-2 text-sm text-slate-700">
                    <input type="checkbox" name="memberIds" value={c.id} className="h-4 w-4 shrink-0 rounded border-slate-300" />
                    <span className="min-w-0 break-words">{c.name}</span>
                  </label>
                ))}
              </div>
            </fieldset>
            <Button type="submit">Créer le groupe</Button>
          </form>
        </CardContent></Card>
      )}
    </div>
  )
}
