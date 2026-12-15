import { Role } from "@prisma/client"
import type { DefaultSession } from "next-auth"

declare module "next-auth" {
  interface Session {
    user: {
      id: string
      role: Role
      companyId: string | null
      /** Rôle réel de l'appartenance active ; `role` peut être présenté ADMIN sur les routes d'un module coché. */
      baseRole?: Role
      /** Modules cochés par le SUPER_ADMIN pour la fiche de la société active (accès délégués). */
      moduleGrants?: string[]
    } & DefaultSession["user"]
  }

  interface User {
    role: Role
    companyId: string | null
    moduleGrants?: string[]
  }
}

declare module "next-auth/jwt" {
  interface JWT {
    id: string
    role: Role
    companyId: string | null
    moduleGrants?: string[]
  }
}
