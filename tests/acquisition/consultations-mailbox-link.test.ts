process.env.DATABASE_URL ??= "postgresql://test:test@localhost:5432/test"

import { describe, it } from "node:test"
import assert from "node:assert/strict"
import type { PrismaClient } from "@prisma/client"
import { ensureConsultationsMailboxLink } from "@/lib/acquisition/connector/consultations-mailbox-link"
import { GmailMailProviderAdapter, buildAcquisitionGmailLookbackQuery } from "@/lib/acquisition/connector/gmail-mail-provider.adapter"
import { acquisitionGmailOAuthErrorMessage } from "@/lib/acquisition/connector/acquisition-mailbox-health"

const COMPANY = "societe-1"
const PARTNERS = [{ sourceId: "source-1", partnerId: "partenaire-1" }, { sourceId: "source-2", partnerId: "partenaire-2" }]

function fakeDb(configs: unknown[]) {
  const created: Record<string, unknown>[] = []
  let locks = 0
  const tx = {
    $executeRaw: async () => { locks++; return 1 },
    integrationConnection: {
      findMany: async ({ where }: { where: Record<string, unknown> }) => {
        assert.deepEqual(where, {
          companyId: COMPANY, connectorType: "platform.mail.legacy", status: "ACTIVE", secretBackend: "LEGACY_GMAIL",
        })
        return [...configs, ...created.map((c) => c.config)].map((config) => ({ config }))
      },
      create: async ({ data }: { data: Record<string, unknown> }) => { created.push(data); return data },
    },
  }
  const db = { $transaction: async (fn: (t: typeof tx) => unknown) => fn(tx) } as unknown as PrismaClient
  return { db, created, locks: () => locks }
}

describe("Lien d'une nouvelle boîte de consultations", () => {
  it("reprend les partenaires de la boîte déjà reliée, sous verrou", async () => {
    const f = fakeDb([{ channel: "mail_shadow" }, { gmailMailboxId: "ancienne", sourcePartners: PARTNERS }])
    assert.equal(await ensureConsultationsMailboxLink({ companyId: COMPANY, mailboxId: "nouvelle" }, f.db), "CREATED")
    assert.equal(f.locks(), 1)
    assert.equal(f.created.length, 1)
    assert.equal(f.created[0].companyId, COMPANY)
    assert.deepEqual(f.created[0].config, { gmailMailboxId: "nouvelle", sourcePartners: PARTNERS })
  })

  it("reconnexion : jamais deux liens pour la même boîte", async () => {
    const f = fakeDb([{ gmailMailboxId: "ancienne", sourcePartners: PARTNERS }])
    await ensureConsultationsMailboxLink({ companyId: COMPANY, mailboxId: "nouvelle" }, f.db)
    assert.equal(await ensureConsultationsMailboxLink({ companyId: COMPANY, mailboxId: "nouvelle" }, f.db), "EXISTING")
    assert.equal(await ensureConsultationsMailboxLink({ companyId: COMPANY, mailboxId: "ancienne" }, f.db), "EXISTING")
    assert.equal(f.created.length, 1)
  })

  it("société sans boîte reliée : rien n'est créé", async () => {
    const f = fakeDb([{ channel: "mail_shadow" }])
    assert.equal(await ensureConsultationsMailboxLink({ companyId: COMPANY, mailboxId: "nouvelle" }, f.db), "NO_REFERENCE")
    assert.equal(f.created.length, 0)
  })

  it("échec du lien : message clair dans Paramètres", () => {
    assert.match(String(acquisitionGmailOAuthErrorMessage("mailbox_link_failed")), /reliée au tri des consultations/)
  })
})

describe("Point de départ d'une boîte ajoutée", () => {
  const domains = ["lauralu.fr"]

  it("boîte récente : lue à partir de sa connexion, à la seconde", () => {
    const readFrom = new Date(Date.now() - 2 * 86_400_000)
    const built = buildAcquisitionGmailLookbackQuery(30, domains, readFrom)
    assert.ok(built.ok)
    assert.equal(built.query, `after:${Math.floor(readFrom.getTime() / 1000)} (from:@lauralu.fr)`)
  })

  it("première boîte ou connexion ancienne : fenêtre habituelle inchangée", () => {
    const usual = buildAcquisitionGmailLookbackQuery(30, domains)
    assert.ok(usual.ok)
    assert.match(usual.query, /^after:\d{4}\/\d{2}\/\d{2} /)
    assert.deepEqual(buildAcquisitionGmailLookbackQuery(30, domains, null), usual)
    assert.deepEqual(buildAcquisitionGmailLookbackQuery(30, domains, new Date(Date.now() - 60 * 86_400_000)), usual)
  })

  it("la requête envoyée à Gmail respecte ce point de départ pour la bonne boîte", async () => {
    const readFrom = new Date(Date.now() - 3_600_000)
    const queries: string[] = []
    const asked: unknown[] = []
    const adapter = new GmailMailProviderAdapter({
      connectionClient: { getValidAccessToken: async () => "jeton" },
      apiClient: {
        getProfile: async () => ({ historyId: "1" }),
        listHistory: async () => { throw new Error("inattendu") },
        listMessages: async (_t: string, q: string) => { queries.push(q); return { messages: [] } },
        getMessage: async () => { throw new Error("inattendu") },
        getAttachment: async () => ({ size: 0, data: "" }),
      },
      domainListing: {
        listActiveIdentities: async () => ({ domains, emails: [] }),
        listActiveDomains: async () => domains,
      },
      knownMessageIds: async () => new Set(),
      mailboxReadFrom: async (scope) => { asked.push(scope); return readFrom },
    })
    await adapter.listMessagesPage({ companyId: COMPANY, connectionId: "nouvelle", cursor: "42", pageSize: 50 })
    assert.deepEqual(asked, [{ companyId: COMPANY, connectionId: "nouvelle" }])
    assert.deepEqual(queries, [`after:${Math.floor(readFrom.getTime() / 1000)} (from:@lauralu.fr)`])
  })
})
