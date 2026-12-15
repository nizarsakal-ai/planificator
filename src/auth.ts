import { resolveCompanyAccess } from "@/lib/company-access"
import NextAuth from "next-auth"
import Credentials from "next-auth/providers/credentials"
import Google from "next-auth/providers/google"
import bcrypt from "bcryptjs"
import { z } from "zod"
import { prisma } from "@/lib/prisma"
import { authConfig, edgeSessionCallback } from "@/auth.config"
import { loadModuleGrants } from "@/lib/access/module-grants"
import { currentRoute, presentSessionForRoute } from "@/lib/access/module-session"
import { GOOGLE_REFUSED_ID, GOOGLE_SIGNIN_ERROR_PARAM, isGoogleSignInEnabled, type GoogleRefusal } from "@/lib/auth/google-signin"
import { googleSignInOrSignup, presentUser as presentUserWith, sessionUserFor as sessionUserWith } from "@/lib/auth/session-user"
import { cookies } from "next/headers"
import { GOOGLE_SIGNUP_COOKIE, readGoogleSignupIntent, sessionSecret } from "@/lib/auth/google-signup"

/** Lot 20 : intention d'inscription avec Google (cookie signé), lue une seule fois puis effacée. */
async function takeGoogleSignupIntent() {
  try {
    const jar = await cookies()
    const token = jar.get(GOOGLE_SIGNUP_COOKIE)?.value
    if (token) jar.delete(GOOGLE_SIGNUP_COOKIE)
    return readGoogleSignupIntent(token, sessionSecret())
  } catch { return null }
}

/**
 * Motif d'un refus de connexion, journalisé côté serveur uniquement (jamais renvoyé au navigateur, qui reçoit toujours
 * le même message générique) : aucune adresse, aucun identifiant, aucune valeur saisie. Permet de distinguer un compte
 * jamais activé (invitation non acceptée, fiche RH à compléter) d'un mot de passe erroné.
 */
export type LoginRefusal = "INVALID_INPUT" | "USER_NOT_FOUND" | "USER_INACTIVE" | "BAD_PASSWORD" | "NO_ACTIVE_COMPANY_ACCESS" | GoogleRefusal
export function logLoginRefusal(reason: LoginRefusal, log: (msg: string, data: { reason: LoginRefusal }) => void = console.warn) {
  log("[auth] LOGIN_REFUSED", { reason })
}

// Schéma de validation des credentials
const credentialsSchema = z.object({
  email: z.string().trim().toLowerCase().email(),
  password: z.string().min(1),
})

/**
 * Lot 19 : connexion avec Google (éteinte par défaut, voir google-signin.ts). Google prouve l'adresse ; le compte doit
 * déjà exister. Un refus renvoie un utilisateur marqué, que le rappel `signIn` transforme en retour sur /login.
 */
const googleProvider = isGoogleSignInEnabled()
  ? [Google({
      clientId: process.env.GOOGLE_CLIENT_ID,
      clientSecret: process.env.GOOGLE_CLIENT_SECRET,
      authorization: { params: { scope: "openid email profile", prompt: "select_account" } },
      async profile(googleProfile) {
        // Refus : aucun accès (rôle le plus restreint, aucune société) ; bloqué par `signIn`, puis par `jwt` en garde.
        const refused = { id: GOOGLE_REFUSED_ID, email: null, name: null, image: null, role: "CLIENT" as const, companyId: null, moduleGrants: [] }
        return (await googleSignInOrSignup(prisma, googleProfile, await takeGoogleSignupIntent(), logLoginRefusal)) ?? refused
      },
    })]
  : []

const nextAuth = NextAuth({
  ...authConfig,
  providers: [
    ...googleProvider,
    Credentials({
      credentials: {
        email: { label: "Email", type: "email" },
        password: { label: "Mot de passe", type: "password" },
      },
      async authorize(credentials) {
        // Validation stricte des entrées
        const parsed = credentialsSchema.safeParse(credentials)
        if (!parsed.success) { logLoginRefusal("INVALID_INPUT"); return null }

        const { email, password } = parsed.data

        // Recherche de l'utilisateur avec son profil employé, compte actif
        const user = await sessionUserWith(prisma, email, logLoginRefusal)
        if (!user) return null

        const isValid = await bcrypt.compare(password, user.password)
        if (!isValid) { logLoginRefusal("BAD_PASSWORD"); return null }

        // Accès à une société active, date de dernière connexion, utilisateur de session
        return presentUserWith(prisma, user, logLoginRefusal)
      },
    }),
  ],
  // Merger avec authConfig : ne pas remplacer tout l'objet callbacks
  // (sinon `authorized` / jwt Edge seraient perdus côté config partagée).
  callbacks: {
    ...authConfig.callbacks,
    // Lot 19 : un refus de la connexion Google revient sur la page de connexion avec un message générique.
    async signIn({ user, account }) {
      if (account?.provider === "google" && (!user?.id || user.id === GOOGLE_REFUSED_ID)) return `/login?erreur=${GOOGLE_SIGNIN_ERROR_PARAM}`
      return true
    },
    // Node uniquement : relit Prisma pour garder role/companyId à jour.
    // Le middleware Edge continue d'utiliser edgeJwtCallback (sans Prisma).
    async jwt({ token, user, trigger, session }) {
      if (user) {
        if (user.id === GOOGLE_REFUSED_ID) return null
        token.id = user.id as string
        token.role = (user as { role: typeof token.role }).role
        token.companyId =
          (user as { companyId?: string | null }).companyId ?? null
        token.moduleGrants = (user as { moduleGrants?: string[] }).moduleGrants ?? []
      } else if (token.id) {
        const dbUser = await prisma.user.findUnique({
          where: { id: token.id as string },
          include: { company: { select: { active: true } }, employeeProfiles: { include: { company: { select: { active: true } } } } },
        })
        if (!dbUser || !dbUser.active) return null
        const requested = trigger === "update" && typeof session?.user?.companyId === "string"
          ? session.user.companyId : token.companyId
        const access = resolveCompanyAccess(dbUser, requested)
        if (!access) return null
        token.role = access.role as typeof token.role
        token.companyId = access.companyId
        // Accès délégués : relus à chaque lecture de session, donc effectifs dès que le SUPER_ADMIN coche ou décoche.
        token.moduleGrants = await loadModuleGrants(prisma, dbUser.employeeProfiles.find(p => p.companyId === access.companyId), access)
      }
      return token
    },
    session: edgeSessionCallback,
  },
})

export const { handlers, signIn, signOut, unstable_update } = nextAuth

/**
 * Session serveur. Sans argument (pages, Server Actions, routes) : la session est présentée selon la route en cours —
 * rôle ADMIN sur les seules routes d'un module coché pour la fiche (accès délégués, voir module-session.ts), rôle réel
 * partout ailleurs. Avec arguments (formes middleware / enveloppe de route de next-auth) : comportement d'origine.
 */
export const auth = ((...args: unknown[]) => {
  if (args.length > 0) return (nextAuth.auth as (...a: unknown[]) => unknown)(...args)
  return nextAuth.auth().then((session) => presentSessionForRoute(session, currentRoute()))
}) as typeof nextAuth.auth
