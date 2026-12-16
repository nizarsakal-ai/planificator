/**
 * Lot PA2 — gestionnaires des routes OAuth Super PDP (dépendances injectées, testables). Accès : administrateur
 * facturation de la société de session ; la société vient TOUJOURS de la session, jamais de l'adresse.
 */
import type { PrismaClient } from "@prisma/client"
import { billingAccessMessage, type BillingAccessResult } from "@/lib/billing/access"
import { sirenFromSiret } from "@/lib/billing/settings"
import type { SecretProviderDeps } from "@/lib/integration/persistence/secret-provider.service"
import {
  SUPERPDP_COOKIE, SUPERPDP_MESSAGES, backToSettings, completeSuperPdpOAuth, readCookie, readSuperPdpAppConfig, redirectToSuperPdp, startSuperPdpOAuth,
  type Http, type Rng,
} from "./superpdp-oauth"

export interface SuperPdpRouteDeps {
  access: () => Promise<BillingAccessResult>
  db: PrismaClient
  env?: Record<string, string | undefined>
  now?: () => Date
  rng?: Rng
  http?: Http
  secrets?: SecretProviderDeps
}

type Gate = { ok: true; ctx: { companyId: string; userId: string } } | { ok: false; response: Response }

async function gate(request: Request, d: SuperPdpRouteDeps): Promise<Gate> {
  const a = await d.access()
  if (a.ok) return { ok: true, ctx: { companyId: a.context.companyId, userId: a.context.userId } }
  if (a.reason === "MODULE_DISABLED") return { ok: false, response: new Response(null, { status: 404 }) }
  if (a.reason === "UNAUTHENTICATED") return { ok: false, response: new Response(null, { status: 302, headers: { Location: new URL("/login", request.url).toString(), "Cache-Control": "private, no-store" } }) }
  return { ok: false, response: backToSettings(request, false, billingAccessMessage(a.reason)) }
}

/** GET …/connect : état chiffré en cookie (10 min), puis renvoi vers Super PDP (SIREN et e-mail pré-remplis). */
export async function handleSuperPdpConnect(request: Request, d: SuperPdpRouteDeps): Promise<Response> {
  const g = await gate(request, d)
  if (!g.ok) return g.response
  const cfg = readSuperPdpAppConfig(d.env)
  if (!cfg) return backToSettings(request, false, SUPERPDP_MESSAGES.notConfigured)
  const now = d.now?.() ?? new Date()
  const [company, user] = await Promise.all([
    d.db.company.findUnique({ where: { id: g.ctx.companyId }, select: { siret: true } }),
    d.db.user.findUnique({ where: { id: g.ctx.userId }, select: { email: true } }),
  ])
  const started = startSuperPdpOAuth(g.ctx, cfg, { siren: sirenFromSiret(company?.siret), email: user?.email ?? null, now, rng: d.rng, env: d.env })
  if (!started) return backToSettings(request, false, SUPERPDP_MESSAGES.notConfigured)
  return redirectToSuperPdp(started.authUrl, started.cookie, new URL(cfg.redirectUri).protocol === "https:")
}

/** GET …/callback : état consommé, code échangé, autorisation chiffrée ; retour aux paramètres de facturation. */
export async function handleSuperPdpCallback(request: Request, d: SuperPdpRouteDeps): Promise<Response> {
  const g = await gate(request, d)
  if (!g.ok) return g.response
  const cfg = readSuperPdpAppConfig(d.env)
  if (!cfg) return backToSettings(request, false, SUPERPDP_MESSAGES.notConfigured)
  const q = new URL(request.url).searchParams
  const r = await completeSuperPdpOAuth(d.db, g.ctx, cfg,
    { code: q.get("code"), state: q.get("state"), error: q.get("error"), cookie: readCookie(request, SUPERPDP_COOKIE) },
    { http: d.http, secrets: d.secrets, now: d.now, env: d.env })
  return backToSettings(request, r.ok, r.message)
}
