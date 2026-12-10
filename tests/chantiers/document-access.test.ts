import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { describe, it } from "node:test"
import { documentWorksiteScope, type DocumentAccessDb } from "@/lib/chantiers/document-access"

function fakeDb(opts: { profileClientId?: string; emailMatches?: string[]; employee?: { id: string; ledTeams: { id: string }[] } | null }) {
  return {
    clientProfile: { findFirst: async () => (opts.profileClientId ? { clientId: opts.profileClientId } : null) },
    client: { findMany: async () => (opts.emailMatches ?? []).map(id => ({ id })) },
    employee: { findFirst: async () => opts.employee ?? null },
  } as unknown as DocumentAccessDb
}

describe("documentWorksiteScope — qui peut ouvrir un document de chantier", () => {
  it("CLIENT avec fiche liée : chantiers de sa fiche seulement", async () => {
    const scope = await documentWorksiteScope(fakeDb({ profileClientId: "cli1" }), { id: "u1", role: "CLIENT", companyId: "co1" })
    assert.deepEqual(scope, { clientId: "cli1" })
  })

  it("CLIENT rattaché par son courriel (une seule fiche) : chantiers de cette fiche", async () => {
    const scope = await documentWorksiteScope(fakeDb({ emailMatches: ["cli2"] }), { id: "u1", role: "CLIENT", companyId: "co1", email: "a@b.fr" })
    assert.deepEqual(scope, { clientId: "cli2" })
  })

  it("CLIENT sans fiche ou rattachement ambigu : aucun document", async () => {
    assert.equal(await documentWorksiteScope(fakeDb({}), { id: "u1", role: "CLIENT", companyId: "co1", email: "a@b.fr" }), null)
    assert.equal(await documentWorksiteScope(fakeDb({ emailMatches: ["x", "y"] }), { id: "u1", role: "CLIENT", companyId: "co1", email: "a@b.fr" }), null)
  })

  it("équipe interne : règle inchangée de la fiche chantier", async () => {
    assert.deepEqual(await documentWorksiteScope(fakeDb({}), { id: "u1", role: "ADMIN", companyId: "co1" }), {})
    const scoped = await documentWorksiteScope(fakeDb({ employee: { id: "e1", ledTeams: [] } }), { id: "u1", role: "EMPLOYEE", companyId: "co1" })
    assert.ok(scoped && JSON.stringify(scoped).includes("e1"))
    assert.equal(await documentWorksiteScope(fakeDb({ employee: null }), { id: "u1", role: "EMPLOYEE", companyId: "co1" }), null)
  })

  it("sans société ou sans identifiant : aucun document", async () => {
    assert.equal(await documentWorksiteScope(fakeDb({ profileClientId: "cli1" }), { id: "u1", role: "CLIENT", companyId: null }), null)
  })

  it("portail client : les pièces jointes d'e-mails passent par /api/documents, plus par la route du back-office", () => {
    const page = readFileSync("src/app/(client)/mes-chantiers/[id]/page.tsx", "utf8")
    assert.ok(page.includes("`/api/documents/${doc.id}`"))
    assert.ok(!page.includes("/api/acquisition/attachments/"))
    const route = readFileSync("src/app/api/documents/[id]/route.ts", "utf8")
    assert.ok(route.includes("documentWorksiteScope(prisma, session.user)"))
  })
})
