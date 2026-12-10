/**
 * Lot 19 : retrouver le compte d'une personne dont l'identité vient d'être prouvée (mot de passe ou Google) et en faire
 * l'utilisateur de session. Mêmes contrôles pour les deux : compte actif, accès à une société active ; la date de
 * dernière connexion est mise à jour. Aucun compte n'est créé ici.
 */
import { randomBytes } from "node:crypto"
import bcrypt from "bcryptjs"
import { Prisma, type PrismaClient } from "@prisma/client"
import { createCompanyWithAdmin } from "@/lib/auth/company-signup"
import type { GoogleSignupIntent } from "@/lib/auth/google-signup"
import { resolveCompanyAccess } from "@/lib/company-access"
import { loadModuleGrants } from "@/lib/access/module-grants"
import { planGoogleEmail, type GoogleRefusal } from "@/lib/auth/google-signin"

export type SessionRefusal = "USER_NOT_FOUND" | "USER_INACTIVE" | "NO_ACTIVE_COMPANY_ACCESS" | GoogleRefusal
type Log = (reason: SessionRefusal) => void

/** Compte actif portant cette adresse (casse ignorée), avec ses fiches salarié ; `null` (motif journalisé) sinon. */
export async function sessionUserFor(db: PrismaClient, email: string, log: Log) {
  const user = await db.user.findFirst({
    where: { email: { equals: email, mode: "insensitive" } },
    include: {
      company: { select: { active: true } },
      employeeProfiles: { include: { company: { select: { active: true } } } },
    },
  })
  if (!user) { log("USER_NOT_FOUND"); return null }
  if (!user.active) { log("USER_INACTIVE"); return null }
  return user
}

/** Utilisateur de session : accès à une société active exigé ; date de dernière connexion mise à jour. */
export async function presentUser(db: PrismaClient, user: NonNullable<Awaited<ReturnType<typeof sessionUserFor>>>, log: Log) {
  const access = resolveCompanyAccess(user, user.companyId)
  if (!access) { log("NO_ACTIVE_COMPANY_ACCESS"); return null }
  await db.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } })
  const profile = user.employeeProfiles.find(p => p.companyId === access.companyId)
  const displayName = profile ? `${profile.firstName} ${profile.lastName}` : user.email
  return {
    id: user.id,
    email: user.email,
    name: displayName,
    image: profile?.avatarUrl ?? null,
    role: access.role as typeof user.role,
    companyId: access.companyId,
    moduleGrants: await loadModuleGrants(db, profile, access),
  }
}

type GoogleProfile = { email?: unknown; email_verified?: unknown; name?: unknown }

/** Connexion Google : adresse vérifiée par Google, puis compte existant et mêmes contrôles ; `null` si refusée. */
export async function googleSessionUser(db: PrismaClient, googleProfile: GoogleProfile, log: Log) {
  return googleSignInOrSignup(db, googleProfile, null, log)
}

/**
 * Lot 20 : comme `googleSessionUser`, mais si aucun compte ne porte l'adresse et qu'une intention d'inscription
 * valide est revenue de la page d'inscription, crée l'entreprise et son administrateur (sans mot de passe utilisable :
 * « Mot de passe oublié » permet d'en choisir un). Une adresse déjà prise : connexion au compte existant, rien créé.
 */
export async function googleSignInOrSignup(db: PrismaClient, googleProfile: GoogleProfile, intent: GoogleSignupIntent | null, log: Log) {
  const plan = planGoogleEmail(googleProfile)
  if (!plan.ok) { log(plan.reason); return null }
  if (intent) {
    const exists = await db.user.findFirst({ where: { email: { equals: plan.email, mode: "insensitive" } }, select: { id: true } })
    if (!exists) {
      const rawName = typeof googleProfile.name === "string" ? googleProfile.name.replace(/\s+/g, " ").trim().slice(0, 120) : ""
      try {
        await createCompanyWithAdmin(db, {
          companyName: intent.companyName,
          adminName: rawName.length >= 2 ? rawName : plan.email.split("@")[0],
          email: plan.email,
          passwordHash: await bcrypt.hash(randomBytes(32).toString("hex"), 12),
          via: "google",
        })
      } catch (e) {
        if (!(e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002")) throw e
        log("GOOGLE_SIGNUP_FAILED")   // même adresse créée en même temps ailleurs : on retombe sur la connexion
      }
    }
  }
  const user = await sessionUserFor(db, plan.email, log)
  return user ? presentUser(db, user, log) : null
}
