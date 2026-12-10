/**
 * Accès aux fonctions d'intelligence artificielle (Anthropic).
 *
 * Deux verrous, vérifiés côté serveur avant tout envoi de données au service d'IA :
 * - **la société** peut couper toutes les fonctions d'IA (`company_settings.aiEnabled`, vrai par défaut ; promis par
 *   l'accord de sous-traitance). Vaut aussi pour les traitements automatiques sans utilisateur (extraction, tri des mails) ;
 * - **l'utilisateur** doit avoir donné son accord avant la première utilisation (`users.aiConsentAt`), et peut le retirer
 *   (exigence Apple 5.1.2, politique de confidentialité §4). Vaut pour tout ce qu'un utilisateur déclenche lui-même.
 *   Exception : si un ADMIN a enregistré l'accord collectif de la société pour la version courante du texte
 *   (`company_settings.aiConsentOnBehalfAt`), les utilisateurs de la société n'ont plus à accepter un par un.
 *   Cet accord est absent par défaut : tant qu'il n'est pas enregistré, rien ne change. Un utilisateur qui a retiré
 *   explicitement son accord (`users.aiOptOutAt`) reste exclu, même si la société a donné son accord collectif.
 */
import type { PrismaClient } from "@prisma/client"

/** Version du texte d'information accepté. À changer si l'information affichée change de façon importante. */
export const AI_CONSENT_VERSION = "2026-12-09"

export type AiAccessDenial = "AI_DISABLED_FOR_COMPANY" | "AI_CONSENT_REQUIRED"
export type AiAccess = { ok: true } | { ok: false; code: AiAccessDenial; message: string }

export const AI_DENIAL_MESSAGES: Record<AiAccessDenial, string> = {
  AI_DISABLED_FOR_COMPANY: "Les fonctions d'intelligence artificielle sont désactivées pour votre société (Paramètres).",
  AI_CONSENT_REQUIRED: "Avant d'utiliser l'intelligence artificielle, donnez votre accord dans Mon profil.",
}

type Db = Pick<PrismaClient, "companySettings" | "user">

/** Vrai si l'accord collectif de la société est enregistré pour la version courante du texte d'information. */
export function hasCompanyAiConsent(settings: { aiConsentOnBehalfAt?: Date | null; aiConsentOnBehalfVersion?: string | null } | null | undefined): boolean {
  return Boolean(settings?.aiConsentOnBehalfAt) && settings?.aiConsentOnBehalfVersion === AI_CONSENT_VERSION
}

/**
 * Règle pure : la société d'abord (sans réglage enregistré, l'IA est permise), puis l'accord de l'utilisateur s'il y en a un,
 * sauf si la société a donné son accord collectif.
 */
export function decideAiAccess(input: { companyAiEnabled: boolean | null; companyConsentOnBehalf?: boolean; userConsentAt?: Date | null; userOptedOut?: boolean; requireUserConsent: boolean }): AiAccess {
  if (input.companyAiEnabled === false) return deny("AI_DISABLED_FOR_COMPANY")
  if (input.requireUserConsent && input.userOptedOut) return deny("AI_CONSENT_REQUIRED")
  if (input.requireUserConsent && !input.companyConsentOnBehalf && !input.userConsentAt) return deny("AI_CONSENT_REQUIRED")
  return { ok: true }
}

function deny(code: AiAccessDenial): AiAccess {
  return { ok: false, code, message: AI_DENIAL_MESSAGES[code] }
}

export async function isCompanyAiEnabled(db: Pick<PrismaClient, "companySettings">, companyId: string): Promise<boolean> {
  const settings = await db.companySettings.findUnique({ where: { companyId }, select: { aiEnabled: true } })
  return settings?.aiEnabled ?? true
}

/**
 * À appeler avant tout envoi à l'IA. Avec `userId`, exige aussi l'accord de l'utilisateur ; sans `userId` (tâche
 * automatique), seul l'interrupteur de la société compte.
 */
export async function checkAiAccess(db: Db, input: { companyId: string; userId?: string | null }): Promise<AiAccess> {
  const [settings, user] = await Promise.all([
    db.companySettings.findUnique({
      where: { companyId: input.companyId },
      select: { aiEnabled: true, aiConsentOnBehalfAt: true, aiConsentOnBehalfVersion: true },
    }),
    input.userId ? db.user.findUnique({ where: { id: input.userId }, select: { aiConsentAt: true, aiOptOutAt: true } }) : Promise.resolve(null),
  ])
  return decideAiAccess({
    companyAiEnabled: settings?.aiEnabled ?? null,
    companyConsentOnBehalf: hasCompanyAiConsent(settings),
    userConsentAt: user?.aiConsentAt ?? null,
    userOptedOut: Boolean(user?.aiOptOutAt),
    requireUserConsent: Boolean(input.userId),
  })
}

/** Erreur levée quand un traitement IA est refusé ; le message est en français et peut être montré tel quel. */
export class AiAccessDeniedError extends Error {
  constructor(readonly code: AiAccessDenial) {
    super(AI_DENIAL_MESSAGES[code])
    this.name = "AiAccessDeniedError"
  }
}

export async function assertAiAccess(db: Db, input: { companyId: string; userId?: string | null }): Promise<void> {
  const access = await checkAiAccess(db, input)
  if (!access.ok) throw new AiAccessDeniedError(access.code)
}
