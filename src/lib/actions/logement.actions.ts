"use server"

import { housingTaskTitle } from "@/lib/chantiers/worksite-cancellation-impact"
import { ANTHROPIC_API_BASE_URL } from "@/lib/ai/anthropic-endpoint"
import { revalidatePath } from "next/cache"
import { prisma } from "@/lib/prisma"
import { checkAiAccess } from "@/lib/ai/ai-access"
import { auth } from "@/auth"
import { businessDay } from "@/lib/time/business-day"
import { createLogementSchema, logementSuggestionSchema } from "@/lib/validations/logement"
import { sendLogementCreatedEmail } from "@/lib/email"
import { lockHousingPlace, syncHousingPlacesSafely } from "@/lib/housing/housing-place-sync"
import { stayFitsPlace } from "@/lib/housing/housing-place-key"
import { parseEuroToCents } from "@/lib/housing/housing-costs"
import { capLogementAiText, describeAiErrorForLog, LOGEMENT_AI_TEXT_TRUNCATED_NOTICE, redactLogementTextForAi } from "@/lib/housing/logement-text-cap"

async function requireAdmin() {
  const session = await auth()
  if (!session?.user) throw new Error("Non authentifié")
  if (!["ADMIN", "SUPER_ADMIN", "TEAM_LEADER"].includes(session.user.role)) throw new Error("Accès refusé")
  if (!session.user.companyId) throw new Error("Entreprise introuvable")
  return session.user
}

// ─── Parser le texte libre avec l'IA ────────────────────────────────────────

export async function parseLogementText(rawText: string) {
  const user = await requireAdmin()

  if (!rawText?.trim()) return { error: "Texte vide." }
  // Accord de l'utilisateur et interrupteur IA de la société, avant d'envoyer le texte à l'IA.
  const access = await checkAiAccess(prisma, { companyId: user.companyId!, userId: user.id })
  if (!access.ok) return { error: access.message }

  if (!process.env.ANTHROPIC_API_KEY) {
    return { error: "Clé API Anthropic non configurée. Veuillez utiliser le formulaire manuel." }
  }

  // Au plus 8 000 caractères envoyés à l'IA ; l'utilisateur est prévenu si le texte a été coupé.
  const { text: cappedText, truncated } = capLogementAiText(rawText)
  // Puis e-mails, IBAN/BIC et cartes masqués (téléphone, adresse et code gardés : champs extraits).
  const aiText = redactLogementTextForAi(cappedText)

  try {
    const Anthropic = (await import("@anthropic-ai/sdk")).default
    const client = new Anthropic({ baseURL: ANTHROPIC_API_BASE_URL, apiKey: process.env.ANTHROPIC_API_KEY })

    const today = businessDay(new Date()).toISOString().split("T")[0]

    const systemPrompt = `Tu es un assistant qui extrait des informations de réservation de logement depuis un texte en français.
Aujourd'hui nous sommes le ${today}. Si l'utilisateur dit "juin" sans année, utilise l'année en cours (${today.slice(0, 4)}).
Réponds UNIQUEMENT en JSON valide, sans markdown, sans explication, sans balises de code.
Format attendu (toutes les valeurs peuvent être null si non trouvées) :
{
  "teamName": "string ou null",
  "startDate": "YYYY-MM-DD ou null",
  "endDate": "YYYY-MM-DD ou null",
  "address": "string ou null",
  "city": "string ou null",
  "zipCode": "string ou null",
  "doorCode": "string ou null",
  "contactName": "string ou null",
  "contactPhone": "string ou null",
  "notes": "string ou null"
}`

    const message = await client.messages.create({
      model: "claude-haiku-4-5-20251001",
      max_tokens: 512,
      system: systemPrompt,
      messages: [
        {
          role: "user",
          content: `Extrais les informations de réservation depuis ce texte :\n\n${aiText}`,
        },
      ],
    })

    const content = message.content[0]
    if (content?.type !== "text") return { error: "Réponse IA inattendue." }

    const parsed = logementSuggestionSchema.safeParse(JSON.parse(content.text))
    if (!parsed.success) return { error: "Réponse IA inattendue. Veuillez utiliser le formulaire manuel." }
    return { success: true, data: parsed.data, notice: truncated ? LOGEMENT_AI_TEXT_TRUNCATED_NOTICE : undefined }
  } catch (err) {
    // Jamais l'erreur complète : elle peut contenir le texte collé (adresses, codes, téléphones).
    console.error("[parseLogementText]", describeAiErrorForLog(err))
    return { error: "L'IA n'a pas pu analyser ce texte. Essayez le formulaire manuel." }
  }
}

// ─── Créer un logement ───────────────────────────────────────────────────────

export async function createLogement(formData: FormData) {
  const user = await requireAdmin()

  const raw = {
    teamId:       formData.get("teamId")       as string,
    startDate:    formData.get("startDate")    as string,
    endDate:      formData.get("endDate")      as string,
    address:      formData.get("address")      as string,
    city:         formData.get("city")         as string || undefined,
    zipCode:      formData.get("zipCode")      as string || undefined,
    doorCode:     formData.get("doorCode")     as string || undefined,
    contactName:  formData.get("contactName")  as string || undefined,
    contactPhone: formData.get("contactPhone") as string || undefined,
    notes:        formData.get("notes")        as string || undefined,
    housingPlaceId: formData.get("housingPlaceId") as string || undefined,
  }

  const parsed = createLogementSchema.safeParse(raw)
  if (!parsed.success) return { error: parsed.error.errors[0].message }

  const team = await prisma.team.findFirst({
    where: { id: parsed.data.teamId, companyId: user.companyId! },
    include: {
      leader: { select: { userId: true } },
      members: {
        where: { leftAt: null },
        include: {
          employee: {
            select: {
              userId: true,
              firstName: true,
              lastName: true,
              user: { select: { email: true } },
            },
          },
        },
      },
    },
  })
  if (!team) return { error: "Équipe introuvable." }

  const startDate = new Date(parsed.data.startDate)
  const endDate   = new Date(parsed.data.endDate)

  const fmtDate = (d: Date) =>
    new Intl.DateTimeFormat("fr-FR", { day: "2-digit", month: "long", year: "numeric", timeZone: "UTC" }).format(d)
  const startLabel = fmtDate(startDate)
  const endLabel   = fmtDate(endDate)

  // Collecter tous les userId à notifier
  const userIds = [
    team.leader.userId,
    ...team.members.map((m) => m.employee.userId),
  ].filter(Boolean) as string[]

  const accommodation = await prisma.$transaction(async (tx) => {
    // Vérifier la fiche dans la transaction avant toute écriture. Une modification concurrente
    // de son adresse doit attendre la fin du rattachement.
    const placeId = parsed.data.housingPlaceId
    if (placeId) {
      const place = await lockHousingPlace(tx, user.companyId!, placeId)
      if (!place || !stayFitsPlace(place, parsed.data)) return null
    }
    const acc = await tx.accommodation.create({
      data: {
        companyId:    user.companyId!,
        teamId:       parsed.data.teamId,
        createdById:  user.id,
        startDate,
        endDate,
        address:      parsed.data.address,
        city:         parsed.data.city     || null,
        zipCode:      parsed.data.zipCode  || null,
        doorCode:     parsed.data.doorCode || null,
        contactName:  parsed.data.contactName  || null,
        contactPhone: parsed.data.contactPhone || null,
        notes:        parsed.data.notes    || null,
        housingPlaceId: placeId ?? null,
      },
    })

    if (userIds.length > 0) {
      await tx.notification.createMany({
        data: userIds.map((userId) => ({
          userId,
          companyId: user.companyId!,
          type:      "ACCOMMODATION_CREATED" as const,
          title:     `Logement réservé — ${team.name}`,
          message:   `Un logement a été réservé pour votre équipe du ${startLabel} au ${endLabel}.`,
          link:      `/planning/moi`,
        })),
      })
    }

    return acc
  })
  if (!accommodation) return { error: "Fiche introuvable ou adresse différente. Rouvrez la fiche ou créez le séjour sans rattachement." }

  // Emails fire-and-forget
  const company = await prisma.company.findUnique({
    where: { id: user.companyId! },
    select: { name: true },
  })

  for (const membre of team.members) {
    const email = membre.employee.user?.email
    if (!email) continue
    sendLogementCreatedEmail({
      to:           email,
      recipientName: `${membre.employee.firstName} ${membre.employee.lastName}`,
      teamName:     team.name,
      address:      `${parsed.data.address}${parsed.data.city ? `, ${parsed.data.city}` : ""}`,
      startLabel,
      endLabel,
      doorCode:     parsed.data.doorCode,
      contactPhone: parsed.data.contactPhone,
      companyName:  company?.name ?? "",
    }).catch(() => {})
  }

  // Ranger le nouveau séjour dans le carnet des logements (sans bloquer la création en cas d'erreur).
  await syncHousingPlacesSafely(prisma, user.companyId!)

  revalidatePath("/logements")
  revalidatePath("/planning/moi")
  return { success: true }
}

// ─── Traitement automatique IA des réservations en attente ───────────────────

export async function autoProcessPendingAccommodations() {
  const user = await requireAdmin()

  const { autoProcessPendingAccommodationsCore } = await import(
    "@/lib/booking/booking-autoprocess.core"
  )
  const { fetchBookingGmailMessageBody } = await import(
    "@/lib/booking/booking-gmail-body.service"
  )

  const Anthropic = (await import("@anthropic-ai/sdk")).default
  // Sans accord de l'utilisateur ou avec l'IA coupée pour la société : traitement sans IA (comme sans clé).
  const access = await checkAiAccess(prisma, { companyId: user.companyId!, userId: user.id })
  const apiKey = access.ok ? process.env.ANTHROPIC_API_KEY : undefined
  const client = apiKey ? new Anthropic({ baseURL: ANTHROPIC_API_BASE_URL, apiKey }) : null

  return autoProcessPendingAccommodationsCore({
    companyId: user.companyId!,
    userId: user.id,
    db: prisma as unknown as import("@/lib/booking/booking-autoprocess.core").AutoProcessDb,
    anthropicApiKey: apiKey,
    fetchGmailBody: (companyId, messageId) =>
      fetchBookingGmailMessageBody(companyId, messageId),
    createAiMessage: async ({ emailText, teamNames, today }) => {
      if (!client) return { type: "other" as const }
      const msg = await client.messages.create({
        model: "claude-haiku-4-5-20251001",
        max_tokens: 512,
        system: `Extrais les informations d'une réservation Booking.com.
Équipes disponibles: ${teamNames}
Aujourd'hui: ${today}
Réponds UNIQUEMENT en JSON valide sans markdown:
{
  "address": "adresse complète ou null",
  "city": "ville ou null",
  "zipCode": "code postal ou null",
  "teamName": "nom exact d'une équipe disponible ou null",
  "doorCode": "code porte ou null",
  "contactPhone": "téléphone ou null",
  "contactName": "nom contact ou null"
}
Pour teamName: cherche un prénom/nom qui correspond à une équipe disponible.`,
        messages: [{ role: "user", content: emailText }],
      })
      const content = msg.content[0]
      if (content.type !== "text") return { type: "other" as const }
      return { type: "text" as const, text: content.text }
    },
    revalidatePath,
  })
}

// ─── Coût et annulation d'un séjour ─────────────────────────────────────────

export async function updateLogementCost(id: string, formData: FormData) {
  const user = await requireAdmin()

  const price = parseEuroToCents(formData.get("totalPrice") as string | null)
  if (price === undefined) return { error: "Prix illisible : écrivez un montant en euros, par exemple 312,50." }

  const rawUntil = ((formData.get("freeCancellationUntil") as string | null) ?? "").trim()
  if (rawUntil && !/^\d{4}-\d{2}-\d{2}$/.test(rawUntil)) return { error: "Date limite d'annulation invalide." }

  const acc = await prisma.accommodation.findFirst({
    where: { id, companyId: user.companyId! },
    select: { id: true },
  })
  if (!acc) return { error: "Logement introuvable." }

  await prisma.accommodation.update({
    where: { id: acc.id },
    data: {
      totalPriceCents: price,
      freeCancellationUntil: rawUntil ? new Date(`${rawUntil}T00:00:00Z`) : null,
    },
  })

  revalidatePath("/logements")
  return { success: true }
}

// ─── Réservation annulée chez l'hébergeur ────────────────────────────────────

/** À utiliser quand l'hébergeur (ou Booking) a confirmé : Planificator n'annule rien lui-même chez lui. */
export async function markLogementCancelled(id: string) {
  const user = await requireAdmin()
  if (user.role === "TEAM_LEADER") return { error: "Seul un administrateur peut noter une réservation annulée." }
  if (typeof id !== "string") return { error: "Logement introuvable." }

  const done = await prisma.$transaction(async (tx) => {
    const stay = await tx.accommodation.findFirst({
      where: { id, companyId: user.companyId!, status: { not: "CANCELLED" } },
      select: { id: true, startDate: true, endDate: true, address: true, city: true, team: { select: { name: true } } },
    })
    if (!stay) return false
    await tx.accommodation.update({ where: { id: stay.id }, data: { status: "CANCELLED" } })
    // Demande d'annulation née d'un chantier annulé : terminée en même temps.
    await tx.task.updateMany({ where: { companyId: user.companyId!, title: housingTaskTitle(stay), status: { not: "DONE" } }, data: { status: "DONE" } })
    await tx.historyLog.create({
      data: { companyId: user.companyId!, actorId: user.id, action: "STATUS_CHANGED", entityType: "Accommodation", entityId: stay.id, detail: `Réservation de logement notée annulée (${stay.team.name}, ${stay.city ?? stay.address})` },
    })
    return true
  })
  if (!done) return { error: "Logement introuvable ou déjà annulé." }

  for (const path of ["/logements", "/taches", "/chantiers"]) revalidatePath(path, "layout")
  revalidatePath("/planning/moi")
  return { success: true }
}

// ─── Supprimer un logement ────────────────────────────────────────────────────

export async function deleteLogement(id: string) {
  const user = await requireAdmin()

  const acc = await prisma.accommodation.findFirst({
    where: { id, companyId: user.companyId! },
  })
  if (!acc) return { error: "Logement introuvable." }

  await prisma.accommodation.delete({ where: { id } })

  revalidatePath("/logements")
  revalidatePath("/planning/moi")
  return { success: true }
}
