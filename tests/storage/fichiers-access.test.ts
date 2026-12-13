/**
 * Route /api/fichiers/<clé> — contrôle d'accès (session, entreprise, chantier, portail client) et réponse.
 * Base doublée (aucune requête réelle), stockage OVH en mémoire.
 */
import assert from "node:assert/strict"
import { describe, it } from "node:test"
import { serveLegacyFile, type FichiersDeps } from "@/lib/storage/fichiers-access"
import { MemoryObjectStorage } from "@/lib/storage/memory-object-storage"
import { ObjectStorageNotConfiguredError } from "@/lib/storage/object-storage"

const DOC_KEY = "companies/c1/documents/w1/11111111-1111-4111-8111-111111111111.pdf"
const AVATAR_KEY = "companies/c1/avatars/22222222-2222-4222-8222-222222222222.jpg"
const HTML_KEY = "companies/c1/documents/w1/33333333-3333-4333-8333-333333333333.html"

type User = { id: string; role: string; companyId: string | null; email?: string }

function setup(options: { documents?: { url: string; worksiteId: string; companyId: string; clientId: string; employeeIds: string[]; name: string; mimeType: string }[] } = {}) {
  const storage = new MemoryObjectStorage()
  void storage.put(DOC_KEY, new TextEncoder().encode("%PDF-1.7"), { contentType: "application/pdf" })
  void storage.put(AVATAR_KEY, new Uint8Array([0xff, 0xd8, 0xff]), { contentType: "image/jpeg" })
  void storage.put(HTML_KEY, new TextEncoder().encode("<script>alert(1)</script>"), { contentType: "text/html" })
  const documents = options.documents ?? [
    { url: `/api/fichiers/${DOC_KEY}`, worksiteId: "w1", companyId: "c1", clientId: "client-1", employeeIds: ["emp-1"], name: "Plan.pdf", mimeType: "application/pdf" },
    { url: `/api/fichiers/${HTML_KEY}`, worksiteId: "w1", companyId: "c1", clientId: "client-1", employeeIds: ["emp-1"], name: "page.html", mimeType: "text/html" },
  ]
  const queries: unknown[] = []
  const db = {
    employee: {
      findFirst: async ({ where }: { where: { userId: string } }) =>
        where.userId === "u-emp" ? { id: "emp-1", ledTeams: [] } : where.userId === "u-emp2" ? { id: "emp-2", ledTeams: [] } : null,
    },
    clientProfile: {
      findFirst: async ({ where }: { where: { userId: string } }) => (where.userId === "u-client" ? { clientId: "client-1" } : where.userId === "u-client2" ? { clientId: "client-2" } : null),
    },
    client: { findMany: async () => [] },
    document: {
      findFirst: async (args: { where: { url: string; worksiteId: string; worksite: Record<string, unknown> } }) => {
        queries.push(args)
        const { url, worksiteId, worksite } = args.where
        const found = documents.find(d => {
          if (d.url !== url || d.worksiteId !== worksiteId || d.companyId !== worksite.companyId) return false
          if ("clientId" in worksite && worksite.clientId !== d.clientId) return false
          // Périmètre « SCOPED » de worksite-access : chantier affecté au salarié.
          const personal = JSON.stringify(worksite).match(/"employeeId":"([^"]+)"/)
          if (personal && !d.employeeIds.includes(personal[1])) return false
          return true
        })
        return found ? { name: found.name, mimeType: found.mimeType } : null
      },
    },
  }
  const deps = (user: User | null, storageFactory: () => MemoryObjectStorage = () => storage): FichiersDeps => ({
    auth: async () => (user ? { user } : null),
    db,
    storage: storageFactory,
  })
  return { storage, deps, queries }
}

const req = (key: string, query = "") => new Request(`https://app.test/api/fichiers/${key}${query}`)
const segments = (key: string) => key.split("/")

const ADMIN: User = { id: "u-admin", role: "ADMIN", companyId: "c1" }

describe("/api/fichiers — accès", () => {
  it("sans session : 401, aucun accès au stockage", async () => {
    const { deps, storage } = setup()
    const res = await serveLegacyFile(req(DOC_KEY), segments(DOC_KEY), deps(null))
    assert.equal(res.status, 401)
    assert.equal(storage.calls.filter(c => c.op === "get").length, 0)
  })

  it("autre entreprise : 404 (aucune fuite d'existence), stockage non lu", async () => {
    const { deps, storage } = setup()
    for (const key of [DOC_KEY, AVATAR_KEY]) {
      const res = await serveLegacyFile(req(key), segments(key), deps({ id: "u-x", role: "ADMIN", companyId: "c2" }))
      assert.equal(res.status, 404)
    }
    assert.equal(storage.calls.filter(c => c.op === "get").length, 0)
  })

  it("clé invalide ou traversée : 404", async () => {
    const { deps } = setup()
    for (const key of ["companies/c1/../c2/avatars/x.jpg", "companies/c1/secrets/x.jpg", "x"]) {
      const res = await serveLegacyFile(req(key), segments(key), deps(ADMIN))
      assert.equal(res.status, 404, key)
    }
  })

  it("administrateur de l'entreprise : octets, type, cache privé, affichage dans le navigateur", async () => {
    const { deps } = setup()
    const res = await serveLegacyFile(req(DOC_KEY), segments(DOC_KEY), deps(ADMIN))
    assert.equal(res.status, 200)
    assert.equal(await res.text(), "%PDF-1.7")
    assert.equal(res.headers.get("content-type"), "application/pdf")
    assert.match(res.headers.get("cache-control")!, /^private/)
    assert.equal(res.headers.get("x-content-type-options"), "nosniff")
    assert.equal(res.headers.get("content-disposition"), `inline; filename="Plan.pdf"`)
  })

  it("?dl=1 : téléchargement forcé", async () => {
    const { deps } = setup()
    const res = await serveLegacyFile(req(DOC_KEY, "?dl=1"), segments(DOC_KEY), deps(ADMIN))
    assert.equal(res.headers.get("content-disposition"), `attachment; filename="Plan.pdf"`)
  })

  it("type exécutable (HTML) : jamais affiché, toujours téléchargé", async () => {
    const { deps } = setup()
    const res = await serveLegacyFile(req(HTML_KEY), segments(HTML_KEY), deps(ADMIN))
    assert.equal(res.status, 200)
    assert.match(res.headers.get("content-disposition")!, /^attachment;/)
  })

  it("document absent de la base (supprimé) : 404 même si l'objet existe encore", async () => {
    const { deps } = setup({ documents: [] })
    const res = await serveLegacyFile(req(DOC_KEY), segments(DOC_KEY), deps(ADMIN))
    assert.equal(res.status, 404)
  })

  it("salarié : document de SON chantier seulement (règle de la fiche chantier)", async () => {
    const { deps } = setup()
    assert.equal((await serveLegacyFile(req(DOC_KEY), segments(DOC_KEY), deps({ id: "u-emp", role: "EMPLOYEE", companyId: "c1" }))).status, 200)
    assert.equal((await serveLegacyFile(req(DOC_KEY), segments(DOC_KEY), deps({ id: "u-emp2", role: "EMPLOYEE", companyId: "c1" }))).status, 404)
    assert.equal((await serveLegacyFile(req(DOC_KEY), segments(DOC_KEY), deps({ id: "u-ghost", role: "EMPLOYEE", companyId: "c1" }))).status, 404)
  })

  it("compte CLIENT : document d'un chantier de SA fiche client (portail /mes-chantiers) ; jamais les autres types", async () => {
    const { deps, queries } = setup()
    const ok = await serveLegacyFile(req(DOC_KEY), segments(DOC_KEY), deps({ id: "u-client", role: "CLIENT", companyId: "c1", email: "c@x.test" }))
    assert.equal(ok.status, 200)
    assert.deepEqual((queries.at(-1) as { where: { worksite: unknown } }).where.worksite, { companyId: "c1", clientId: "client-1" })
    assert.equal((await serveLegacyFile(req(DOC_KEY), segments(DOC_KEY), deps({ id: "u-client2", role: "CLIENT", companyId: "c1" }))).status, 404)
    assert.equal((await serveLegacyFile(req(DOC_KEY), segments(DOC_KEY), deps({ id: "u-unlinked", role: "CLIENT", companyId: "c1" }))).status, 404)
    assert.equal((await serveLegacyFile(req(AVATAR_KEY), segments(AVATAR_KEY), deps({ id: "u-client", role: "CLIENT", companyId: "c1" }))).status, 404)
  })

  it("photo de profil : tout utilisateur interne de l'entreprise", async () => {
    const { deps } = setup()
    const res = await serveLegacyFile(req(AVATAR_KEY), segments(AVATAR_KEY), deps({ id: "u-emp", role: "EMPLOYEE", companyId: "c1" }))
    assert.equal(res.status, 200)
    assert.equal(res.headers.get("content-type"), "image/jpeg")
    assert.deepEqual([...new Uint8Array(await res.arrayBuffer())], [0xff, 0xd8, 0xff])
  })

  it("objet manquant : 404 ; stockage non configuré : 503 ; panne : 502", async () => {
    const { deps } = setup()
    const missing = "companies/c1/avatars/44444444-4444-4444-8444-444444444444.jpg"
    assert.equal((await serveLegacyFile(req(missing), segments(missing), deps(ADMIN))).status, 404)
    const notConfigured = () => { throw new ObjectStorageNotConfiguredError(["OVH_S3_BUCKET"]) }
    assert.equal((await serveLegacyFile(req(AVATAR_KEY), segments(AVATAR_KEY), deps(ADMIN, notConfigured))).status, 503)
    const broken = () => ({ get: async () => { throw new Error("OBJECT_STORAGE_FAILED") } }) as unknown as MemoryObjectStorage
    assert.equal((await serveLegacyFile(req(AVATAR_KEY), segments(AVATAR_KEY), deps(ADMIN, broken))).status, 502)
  })
})
