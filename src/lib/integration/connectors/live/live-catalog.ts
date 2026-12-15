/**
 * PLAN-INTEGRATION-PLATFORM-001 — LOT-8B : catalogue des connexions RÉELLES en lecture seule (Shopify, Mailchimp, Slack).
 *
 * Pour chaque service : les champs saisis par l'administrateur, leur validation stricte, la séparation entre le SECRET
 * (stocké chiffré dans le coffre PLATFORM_ENCRYPTED, jamais relu) et la configuration NON secrète (domaine de la boutique,
 * centre de données, audience), et les hôtes FIXES autorisés pour les appels (SECURITY-SPEC §24 : aucun endpoint libre).
 * 05/12/2026 — Shopify : les applications se créent désormais dans le Dev Dashboard, sans jeton permanent. On saisit
 * l'identifiant client (non secret) et la clé secrète (chiffrée) ; le serveur les échange contre un jeton de 24 heures
 * (voir `oauth/shopify-client-credentials.ts`). Un ancien jeton permanent `shpat_…` déjà enregistré reste utilisable.
 * LOT-8C : Google Agenda n'a AUCUN champ saisi (autorisation OAuth, voir `oauth/google-calendar-oauth.ts`) ; seul
 * l'agenda principal de l'utilisateur est lu (`calendarId = primary`).
 */
import type { LiveConnectorKey } from "@/lib/connectors/connectors.core"

export interface LiveField { name: string; label: string; secret: boolean; placeholder: string; help: string }
export interface LiveConfig { [k: string]: string }
export type ParsedCredentials = { ok: true; secret: string; config: LiveConfig } | { ok: false; error: string }

export const LIVE_FIELDS: Record<LiveConnectorKey, readonly LiveField[]> = {
  shopify: [
    { name: "shopDomain", label: "Adresse de la boutique", secret: false, placeholder: "ma-boutique.myshopify.com", help: "L'adresse de votre boutique qui se termine par .myshopify.com." },
    { name: "clientId", label: "Identifiant client (Client ID)", secret: false, placeholder: "32 chiffres et lettres", help: "Dans Shopify : Dev Dashboard → votre application → Paramètres → Identifiants." },
    { name: "clientSecret", label: "Clé secrète (Client secret)", secret: true, placeholder: "Clé secrète de l'application", help: "Au même endroit que l'identifiant client. Elle est chiffrée dès l'enregistrement et n'est plus jamais affichée. L'application doit être installée sur la boutique, avec seulement les droits de lecture read_orders et read_customers." },
  ],
  mailchimp: [
    { name: "apiKey", label: "Clé d'API", secret: true, placeholder: "…-us21", help: "Mailchimp → Profil → Extras → Clés d'API." },
    { name: "audienceId", label: "Identifiant d'audience", secret: false, placeholder: "a1b2c3d4e5", help: "Audience → Paramètres → Nom et valeurs par défaut." },
  ],
  slack: [
    { name: "botToken", label: "Jeton de robot", secret: true, placeholder: "xoxb-…", help: "Application Slack, droit en lecture : channels:read. Aucun envoi." },
  ],
  google_calendar: [],
}

const SHOP_DOMAIN = /^[a-z0-9][a-z0-9-]{0,60}\.myshopify\.com$/
const SHOPIFY_TOKEN = /^shp(?:at|ca|pa)_[A-Za-z0-9]{20,64}$/
const SHOPIFY_CLIENT_ID = /^[0-9a-f]{32}$/
const SHOPIFY_CLIENT_SECRET = /^[A-Za-z0-9_]{24,128}$/
const MAILCHIMP_KEY = /^[0-9a-f]{32}-(us[0-9]{1,3})$/
const MAILCHIMP_AUDIENCE = /^[0-9a-f]{10}$/
const SLACK_BOT = /^xoxb-[0-9A-Za-z-]{20,200}$/

export const isShopDomain = (v: string): boolean => SHOP_DOMAIN.test(v)
/** Ancien jeton permanent d'une application créée dans l'administration de la boutique (avant 2026). */
export const isShopifyAdminToken = (v: string): boolean => SHOPIFY_TOKEN.test(v)

const field = (form: Record<string, string | undefined>, k: string) => (form[k] ?? "").trim()

/** Valide la saisie ; renvoie le secret à chiffrer et la configuration non secrète, ou un message sans écho de la saisie. */
export function parseLiveCredentials(key: LiveConnectorKey, form: Record<string, string | undefined>): ParsedCredentials {
  switch (key) {
    case "shopify": {
      const shopDomain = field(form, "shopDomain").toLowerCase().replace(/^https?:\/\//, "").replace(/\/+$/, "")
      const clientId = field(form, "clientId").toLowerCase()
      const clientSecret = field(form, "clientSecret")
      if (!SHOP_DOMAIN.test(shopDomain)) return { ok: false, error: "Adresse de boutique invalide : elle doit se terminer par .myshopify.com." }
      if (!SHOPIFY_CLIENT_ID.test(clientId)) return { ok: false, error: "Identifiant client Shopify invalide : il fait 32 caractères (chiffres et lettres de a à f)." }
      if (SHOPIFY_TOKEN.test(clientSecret)) return { ok: false, error: "Ce champ attend la clé secrète de l'application (Client secret), pas un jeton d'accès." }
      if (!SHOPIFY_CLIENT_SECRET.test(clientSecret)) return { ok: false, error: "Clé secrète Shopify invalide : recopiez-la en entier, sans espace." }
      return { ok: true, secret: clientSecret, config: { shopDomain, clientId } }
    }
    case "mailchimp": {
      const apiKey = field(form, "apiKey")
      const audienceId = field(form, "audienceId").toLowerCase()
      const m = MAILCHIMP_KEY.exec(apiKey)
      if (!m) return { ok: false, error: "Clé d'API Mailchimp invalide (32 caractères suivis de -us…)." }
      if (!MAILCHIMP_AUDIENCE.test(audienceId)) return { ok: false, error: "Identifiant d'audience invalide (10 caractères)." }
      return { ok: true, secret: apiKey, config: { dataCenter: m[1], audienceId } }
    }
    case "slack": {
      const token = field(form, "botToken")
      if (!SLACK_BOT.test(token)) return { ok: false, error: "Jeton de robot Slack invalide (format xoxb-…)." }
      return { ok: true, secret: token, config: {} }
    }
    case "google_calendar":
      return { ok: false, error: "Google Agenda se connecte avec le bouton « Se connecter avec Google », sans saisie d'identifiant." }
  }
}

/** Configuration lue en base : revalidée avant tout appel (jamais d'hôte dérivé d'une valeur non contrôlée). */
export function readLiveConfig(key: LiveConnectorKey, raw: unknown): LiveConfig | null {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return null
  const o = raw as Record<string, unknown>
  const str = (k: string) => (typeof o[k] === "string" ? (o[k] as string) : "")
  switch (key) {
    case "shopify": {
      if (!SHOP_DOMAIN.test(str("shopDomain"))) return null
      // Sans identifiant client : ancienne connexion par jeton permanent. Avec : il doit être bien formé.
      if (!str("clientId")) return { shopDomain: str("shopDomain") }
      return SHOPIFY_CLIENT_ID.test(str("clientId")) ? { shopDomain: str("shopDomain"), clientId: str("clientId") } : null
    }
    case "mailchimp": return /^us[0-9]{1,3}$/.test(str("dataCenter")) && MAILCHIMP_AUDIENCE.test(str("audienceId")) ? { dataCenter: str("dataCenter"), audienceId: str("audienceId") } : null
    case "slack": return {}
    case "google_calendar": return str("calendarId") === "primary" ? { calendarId: "primary" } : null
  }
}

/** Hôte unique autorisé pour un service, dérivé seulement d'une configuration validée (§24). */
export function liveHost(key: LiveConnectorKey, config: LiveConfig): string {
  switch (key) {
    case "shopify": return config.shopDomain
    case "mailchimp": return `${config.dataCenter}.api.mailchimp.com`
    case "slack": return "slack.com"
    case "google_calendar": return "www.googleapis.com"
  }
}
