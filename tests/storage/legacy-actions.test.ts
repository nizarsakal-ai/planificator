/**
 * Actions serveur réelles (documents de chantier, signature, note de frais, photo de profil) avec
 * FILE_STORAGE_PROVIDER=ovh : le fichier part chez OVH (stockage en mémoire) et la base reçoit un chemin
 * /api/fichiers/… ; aucune requête Cloudinary. Doubles : @/auth, @/lib/prisma, next/cache (mock.module).
 *
 * Exécution : npm run test:storage (drapeau --experimental-test-module-mocks).
 */
import assert from "node:assert/strict"
import { after, before, beforeEach, describe, it, mock } from "node:test"
import sharp from "sharp"
import { MemoryObjectStorage } from "@/lib/storage/memory-object-storage"
import { setObjectStorageForTests } from "@/lib/storage/object-storage"

type Call = { model: string; method: string; args: Record<string, unknown> }

const state = {
  session: null as null | { user: { id: string; role: string; companyId: string; email?: string } },
  calls: [] as Call[],
  responses: {} as Record<string, unknown>,
}

const prismaDouble = new Proxy({}, {
  get(_target, model) {
    if (typeof model !== "string") return undefined
    return new Proxy({}, {
      get(_t, method) {
        if (typeof method !== "string") return undefined
        return async (args: Record<string, unknown>) => {
          state.calls.push({ model, method, args })
          const response = state.responses[`${model}.${method}`]
          return typeof response === "function" ? (response as (a: unknown) => unknown)(args) : response ?? null
        }
      },
    })
  },
})

mock.module("@/auth", { namedExports: { auth: async () => state.session } })
mock.module("@/lib/prisma", { namedExports: { prisma: prismaDouble } })
mock.module("next/cache", { namedExports: { revalidatePath: () => undefined } })

const storage = new MemoryObjectStorage()
let previousProvider: string | undefined

before(() => {
  previousProvider = process.env.FILE_STORAGE_PROVIDER
  process.env.FILE_STORAGE_PROVIDER = "ovh"
  setObjectStorageForTests(storage)
})
after(() => {
  if (previousProvider === undefined) delete process.env.FILE_STORAGE_PROVIDER
  else process.env.FILE_STORAGE_PROVIDER = previousProvider
  setObjectStorageForTests(null)
})
beforeEach(() => {
  storage.objects.clear()
  storage.calls.length = 0
  state.calls = []
  state.responses = {}
})

const ADMIN = { user: { id: "u-admin", role: "ADMIN", companyId: "c1" } }
const FICHIER = /^\/api\/fichiers\/companies\/c1\//

function keyOf(url: string) {
  return url.replace("/api/fichiers/", "")
}

describe("FILE_STORAGE_PROVIDER=ovh — actions historiques", () => {
  it("document de chantier : objet OVH sous le chantier, chemin /api/fichiers en base", async () => {
    const { uploadDocument } = await import("@/lib/actions/document.actions")
    state.session = ADMIN
    state.responses["worksite.findFirst"] = { id: "w1" }
    const form = new FormData()
    form.set("worksiteId", "w1")
    form.set("type", "PLAN")
    form.set("file", new File([new TextEncoder().encode("%PDF-1.7")], "Plan RDC.pdf", { type: "application/pdf" }))
    assert.deepEqual(await uploadDocument(form), { success: true })
    const created = state.calls.find(c => c.model === "document" && c.method === "create")!.args.data as { url: string; mimeType: string; name: string }
    assert.match(created.url, /^\/api\/fichiers\/companies\/c1\/documents\/w1\/[0-9a-f-]{36}\.pdf$/)
    assert.equal(created.name, "Plan RDC.pdf")
    const object = storage.objects.get(keyOf(created.url))!
    assert.equal(object.contentType, "application/pdf")
    assert.equal(new TextDecoder().decode(object.body), "%PDF-1.7")
  })

  it("suppression d'un document OVH : objet supprimé puis ligne supprimée", async () => {
    const { deleteDocument } = await import("@/lib/actions/document.actions")
    state.session = ADMIN
    const key = "companies/c1/documents/w1/11111111-1111-4111-8111-111111111111.pdf"
    await storage.put(key, new Uint8Array([1]))
    state.responses["document.findFirst"] = { id: "doc1", url: `/api/fichiers/${key}`, sourceAcquisitionAttachmentId: null }
    assert.deepEqual(await deleteDocument("doc1", "w1"), { success: true })
    assert.equal(storage.objects.has(key), false)
    assert.ok(state.calls.some(c => c.model === "document" && c.method === "delete"))
  })

  it("signature : PNG décodé, chemin /api/fichiers ; ancienne signature OVH supprimée ; donnée invalide refusée", async () => {
    const { saveSignature } = await import("@/lib/actions/signature.actions")
    state.session = { user: { id: "u-lead", role: "TEAM_LEADER", companyId: "c1" } }
    state.responses["employee.findFirst"] = { id: "emp-1" }
    const oldKey = "companies/c1/signatures/22222222-2222-4222-8222-222222222222.png"
    await storage.put(oldKey, new Uint8Array([1]))
    state.responses["assignment.findFirst"] = { id: "as1", worksiteId: "w1", signature: { signatureUrl: `/api/fichiers/${oldKey}` } }
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3])
    assert.deepEqual(await saveSignature("as1", `data:image/png;base64,${png.toString("base64")}`), { success: true })
    const upsert = state.calls.find(c => c.model === "signature" && c.method === "upsert")!.args as { create: { signatureUrl: string } }
    assert.match(upsert.create.signatureUrl, /^\/api\/fichiers\/companies\/c1\/signatures\/[0-9a-f-]{36}\.png$/)
    assert.deepEqual([...storage.objects.get(keyOf(upsert.create.signatureUrl))!.body], [...png])
    assert.equal(storage.objects.has(oldKey), false)

    state.calls = []
    assert.deepEqual(await saveSignature("as1", "data:text/html;base64,PHNjcmlwdD4="), { error: "Signature invalide" })
    assert.equal(state.calls.some(c => c.model === "signature"), false)
  })

  it("note de frais : justificatif chez OVH, chemin /api/fichiers en base", async () => {
    const { createExpenseReport } = await import("@/lib/actions/expense.actions")
    state.session = { user: { id: "u-emp", role: "EMPLOYEE", companyId: "c1" } }
    state.responses["employee.findFirst"] = { id: "emp-1", firstName: "A", lastName: "B" }
    state.responses["user.findMany"] = []
    const form = new FormData()
    form.set("date", "2026-12-01")
    form.set("amount", "12.5")
    form.set("category", "REPAS")
    form.set("description", "Déjeuner chantier")
    form.set("receipt", new File([new Uint8Array([0xff, 0xd8])], "ticket.jpg", { type: "image/jpeg" }))
    assert.deepEqual(await createExpenseReport(form), { success: true })
    const data = state.calls.find(c => c.model === "expenseReport" && c.method === "create")!.args.data as { receiptUrl: string }
    assert.match(data.receiptUrl, /^\/api\/fichiers\/companies\/c1\/receipts\/[0-9a-f-]{36}\.jpg$/)
    assert.equal(storage.objects.get(keyOf(data.receiptUrl))!.contentType, "image/jpeg")
  })

  it("photo de profil : recadrée en 300×300 côté serveur, JPEG chez OVH ; ancienne photo OVH supprimée", async () => {
    const { updateEmployeAvatar } = await import("@/lib/actions/employe.actions")
    state.session = ADMIN
    const oldKey = "companies/c1/avatars/33333333-3333-4333-8333-333333333333.jpg"
    await storage.put(oldKey, new Uint8Array([1]))
    state.responses["employee.findFirst"] = { id: "e1", avatarUrl: `/api/fichiers/${oldKey}` }
    const source = await sharp({ create: { width: 800, height: 500, channels: 3, background: { r: 200, g: 30, b: 30 } } }).png().toBuffer()
    const form = new FormData()
    form.set("file", new File([new Uint8Array(source)], "moi.png", { type: "image/png" }))
    const result = await updateEmployeAvatar("e1", form) as { success: boolean; avatarUrl: string }
    assert.equal(result.success, true)
    assert.match(result.avatarUrl, FICHIER)
    assert.match(result.avatarUrl, /\/avatars\/[0-9a-f-]{36}\.jpg$/)
    const update = state.calls.find(c => c.model === "employee" && c.method === "update")!.args.data as { avatarUrl: string }
    assert.equal(update.avatarUrl, result.avatarUrl)
    const stored = storage.objects.get(keyOf(result.avatarUrl))!
    assert.equal(stored.contentType, "image/jpeg")
    const meta = await sharp(stored.body).metadata()
    assert.deepEqual([meta.width, meta.height, meta.format], [300, 300, "jpeg"])
    assert.equal(storage.objects.has(oldKey), false)
  })

  it("photo illisible : refus sans écriture", async () => {
    const { updateEmployeAvatar } = await import("@/lib/actions/employe.actions")
    state.session = ADMIN
    state.responses["employee.findFirst"] = { id: "e1", avatarUrl: null }
    const form = new FormData()
    form.set("file", new File([new Uint8Array([1, 2, 3])], "x.png", { type: "image/png" }))
    const result = await updateEmployeAvatar("e1", form) as { error?: string }
    assert.match(result.error ?? "", /Image illisible/)
    assert.equal(storage.objects.size, 0)
  })
})
