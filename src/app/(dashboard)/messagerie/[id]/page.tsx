// Heures RH, lot 6 : une conversation de la messagerie interne. Drapeaux HR_HOURS_ENABLED et HR_MESSAGING_ENABLED.
// 404 si la personne connectée n'y participe pas (même réponse qu'une conversation inexistante).
import type { Metadata } from "next"
import { notFound } from "next/navigation"
import { PageBanner } from "@/components/layout/PageBanner"
import { prisma } from "@/lib/prisma"
import { hrMessagingPageAccess } from "@/lib/hr-hours/access"
import { openThread } from "@/lib/hr-hours/staff-chat.service"
import { serverNow } from "@/lib/billing/clock"
import { ChatThread } from "@/components/hr-hours/ChatThread"

export const metadata: Metadata = { title: "Messagerie" }
const ID = /^[A-Za-z0-9_-]{1,64}$/

export default async function ConversationPage({ params }: { params: Promise<{ id: string }> }) {
  const self = await hrMessagingPageAccess()
  const { id } = await params
  if (!self || !ID.test(id)) notFound()
  const thread = await openThread(prisma, self, id, serverNow())
  if (!thread) notFound()
  return (
    <div className="space-y-4">
      <PageBanner theme="planning" title="Messagerie" subtitle="Les échanges entre collègues de l'entreprise" />
      <p className="text-sm"><a href="/messagerie" className="font-medium text-pf-primary-ink underline">← Toutes les conversations</a></p>
      <ChatThread conversationId={thread.id} label={thread.label} members={thread.group ? thread.members : []} initial={thread.messages} />
    </div>
  )
}
