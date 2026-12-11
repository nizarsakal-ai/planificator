"use server"

import { revalidatePath } from "next/cache"
import { auth } from "@/auth"
import { prisma } from "@/lib/prisma"
import { AI_CONSENT_VERSION } from "@/lib/ai/ai-access"

// Accord de l'utilisateur pour l'IA (Mon profil) et interrupteur IA de la société (Paramètres, ADMIN ou SUPER_ADMIN).
// Chaque changement est tracé dans l'historique (date, version, auteur).

type Result = { ok: true } | { ok: false; error: string }

const AI_CONSENT_ENTITY = "AI_CONSENT"
const AI_COMPANY_SWITCH_ENTITY = "AI_COMPANY_SWITCH"
const AI_COMPANY_CONSENT_ENTITY = "AI_COMPANY_CONSENT"

export async function setOwnAiConsent(accept: boolean): Promise<Result> {
  const session = await auth()
  const user = session?.user
  if (!user?.id) return { ok: false, error: "Connexion requise." }
  const now = new Date()
  await prisma.$transaction(async (tx) => {
    await tx.user.update({
      where: { id: user.id },
      data: accept
        ? { aiConsentAt: now, aiConsentVersion: AI_CONSENT_VERSION, aiOptOutAt: null }
        : { aiConsentAt: null, aiConsentVersion: null, aiOptOutAt: now },
    })
    if (user.companyId) {
      await tx.historyLog.create({
        data: {
          companyId: user.companyId,
          actorId: user.id,
          action: accept ? "CREATED" : "DELETED",
          entityType: AI_CONSENT_ENTITY,
          entityId: user.id,
          detail: accept ? `Accord pour l'intelligence artificielle (version ${AI_CONSENT_VERSION})` : "Retrait de l'accord pour l'intelligence artificielle",
          newValue: accept ? { version: AI_CONSENT_VERSION, acceptedAt: now.toISOString() } : { withdrawnAt: now.toISOString() },
        },
      })
    }
  })
  revalidatePath("/profil")
  return { ok: true }
}

export async function setCompanyAiEnabled(enabled: boolean): Promise<Result> {
  const session = await auth()
  const user = session?.user
  if (!user?.id || !user.companyId) return { ok: false, error: "Connexion requise." }
  if (user.role !== "ADMIN" && user.role !== "SUPER_ADMIN") return { ok: false, error: "Réservé aux administrateurs." }
  const companyId = user.companyId
  await prisma.$transaction(async (tx) => {
    await tx.companySettings.upsert({ where: { companyId }, create: { companyId, aiEnabled: enabled }, update: { aiEnabled: enabled } })
    await tx.historyLog.create({
      data: {
        companyId,
        actorId: user.id,
        action: "UPDATED",
        entityType: AI_COMPANY_SWITCH_ENTITY,
        entityId: companyId,
        detail: enabled ? "Fonctions d'intelligence artificielle autorisées pour la société" : "Fonctions d'intelligence artificielle coupées pour la société",
        newValue: { aiEnabled: enabled },
      },
    })
  })
  revalidatePath("/parametres")
  return { ok: true }
}

/**
 * Accord collectif : un ADMIN accepte, au nom de la société, l'utilisation de l'IA par ses utilisateurs (ou retire cet accord).
 * Réservé aux administrateurs, tracé dans l'historique (auteur, date, version). Un utilisateur qui a retiré son propre accord reste exclu (son choix prime).
 */
export async function setCompanyAiConsentOnBehalf(accept: boolean): Promise<Result> {
  const session = await auth()
  const user = session?.user
  if (!user?.id) return { ok: false, error: "Connexion requise." }
  if (user.role !== "ADMIN" && user.role !== "SUPER_ADMIN") return { ok: false, error: "Réservé aux administrateurs." }
  if (!user.companyId) return { ok: false, error: "Aucune société associée à ce compte." }
  const companyId = user.companyId
  const now = new Date()
  const data = accept
    ? { aiConsentOnBehalfAt: now, aiConsentOnBehalfBy: user.id, aiConsentOnBehalfVersion: AI_CONSENT_VERSION }
    : { aiConsentOnBehalfAt: null, aiConsentOnBehalfBy: null, aiConsentOnBehalfVersion: null }
  await prisma.$transaction(async (tx) => {
    await tx.companySettings.upsert({ where: { companyId }, create: { companyId, ...data }, update: data })
    await tx.historyLog.create({
      data: {
        companyId,
        actorId: user.id,
        action: accept ? "CREATED" : "DELETED",
        entityType: AI_COMPANY_CONSENT_ENTITY,
        entityId: companyId,
        detail: accept
          ? `Accord collectif de la société pour l'intelligence artificielle (version ${AI_CONSENT_VERSION})`
          : "Retrait de l'accord collectif de la société pour l'intelligence artificielle",
        newValue: accept ? { version: AI_CONSENT_VERSION, acceptedAt: now.toISOString(), acceptedBy: user.id } : { withdrawnAt: now.toISOString() },
      },
    })
  })
  revalidatePath("/parametres")
  revalidatePath("/profil")
  return { ok: true }
}
