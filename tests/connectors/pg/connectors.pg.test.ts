/**
 * Centre de connecteurs sur une base PostgreSQL JETABLE. Simulation retirée (05/12/2026) : désactivé par défaut, mode
 * SIMULATION et anciennes clés refusés par le service, vestiges de simulation (réglage, exécutions, éléments fictifs)
 * jamais affichés, isolation entre entreprises, garanties de la base, et AUCUN appel réseau (fetch remplacé par un
 * compteur pendant tout le fichier). La synchronisation réelle est couverte par tests/integration/connectors/live/pg/.
 * Exécution : TEST_PG_ADMIN_URL=postgresql://postgres@127.0.0.1:5432/postgres \
 *   sh tests/billing/pg/with-disposable-db.sh connectors npm run test:connectors:pg
 */
import assert from "node:assert/strict"
import { after, before, describe, it } from "node:test"
import { PrismaClient } from "@prisma/client"
import * as svc from "@/lib/connectors/connectors.service"
import { listStagedRecords, loadConnectorCenter } from "@/lib/connectors/queries"
import { CONNECTOR_ERRORS } from "@/lib/connectors/connectors.core"

const db = new PrismaClient()
const A = { companyId: "coA", userId: "uA" }
const B = { companyId: "coB", userId: "uB" }
const ok = <T>(r: { ok: true; value: T } | { ok: false; error: string }): T => { assert.ok(r.ok, r.ok ? "" : r.error); return (r as { ok: true; value: T }).value }
const originalFetch = globalThis.fetch
let networkCalls = 0
const HASH = "a".repeat(64)

before(async () => {
  globalThis.fetch = (async () => { networkCalls++; throw new Error("réseau interdit en test") }) as typeof fetch
  await db.$executeRawUnsafe(`INSERT INTO companies(id,name,slug,"updatedAt") VALUES ('coA','A','a',now()),('coB','B','b',now())`)
  // Acteurs du journal (history_logs.actorId → users.id) : la clé étrangère et l'historique sont conservés tels quels.
  await db.$executeRawUnsafe(`INSERT INTO users(id,email,password,"updatedAt") VALUES ('uA','a@x.test','x',now()),('uB','b@x.test','x',now())`)
})
after(async () => {
  globalThis.fetch = originalFetch
  await db.$disconnect()
})

describe("modes", () => {
  it("désactivé par défaut ; simulation, mode inconnu et anciennes clés refusés ; LIVE refusé sans identifiants vérifiés", async () => {
    assert.deepEqual(await svc.setConnectorMode(db, A, "shopify", "SIMULATION"), { ok: false, error: CONNECTOR_ERRORS.mode }, "la simulation n'existe plus")
    assert.deepEqual(await svc.setConnectorMode(db, A, "shopify", "REAL"), { ok: false, error: CONNECTOR_ERRORS.mode })
    assert.deepEqual(await svc.setConnectorMode(db, A, "shopify", "LIVE"), { ok: false, error: CONNECTOR_ERRORS.liveUnavailable })
    assert.deepEqual(await svc.setConnectorMode(db, A, "shopify", "LIVE", undefined, { liveAllowed: true }), { ok: false, error: CONNECTOR_ERRORS.liveUnavailable }, "filet de la base : aucune connexion active")
    assert.deepEqual(await svc.setConnectorMode(db, A, "shopify", "DISABLED"), { ok: false, error: CONNECTOR_ERRORS.sameMode })
    for (const gone of ["stripe", "meta_ads", "google_ads", "chatgpt", "outlook", "sharepoint", "hubspot"]) {
      assert.deepEqual(await svc.setConnectorMode(db, A, gone, "DISABLED"), { ok: false, error: CONNECTOR_ERRORS.notFound }, gone)
      assert.deepEqual(await svc.resetConnectorWatermark(db, A, gone), { ok: false, error: CONNECTOR_ERRORS.notFound }, gone)
      assert.equal(await svc.readConnectorSetting(db, A, gone), null, gone)
    }
    assert.deepEqual(await svc.resetConnectorWatermark(db, A, "shopify"), { ok: false, error: CONNECTOR_ERRORS.notLive })
    assert.equal(await db.connectorSetting.count(), 0, "aucun refus n'écrit")
    assert.equal(await db.connectorSyncRun.count(), 0)
    assert.equal(await db.connectorStagedRecord.count(), 0)
    assert.ok((await loadConnectorCenter(db, "coA")).connectors.every((c) => c.mode === "DISABLED"))
  })
})

describe("vestiges de l'ancienne simulation (lignes restées en base)", () => {
  it("réglage en SIMULATION lu comme désactivé ; exécutions simulées et éléments fictifs jamais affichés ni comptés", async () => {
    // État laissé par l'ancienne version : réglage en simulation avec curseur, une exécution, deux éléments fictifs.
    await db.$executeRawUnsafe(`INSERT INTO connector_settings(id,"companyId","connectorKey",mode,watermark,"changedById","changedAt") VALUES ('legA','coA','shopify','SIMULATION','{"orders":"seq:12"}','uA',now())`)
    await db.$executeRawUnsafe(`INSERT INTO connector_settings(id,"companyId","connectorKey",mode,"changedById","changedAt") VALUES ('legS','coA','stripe','SIMULATION','uA',now())`)
    await db.$executeRawUnsafe(`INSERT INTO connector_sync_runs(id,"companyId","settingId","connectorKey",mode,status,"triggeredById","startedAt","finishedAt",received,created) VALUES ('runA','coA','legA','shopify','SIMULATION','SUCCEEDED','uA',now(),now(),2,2)`)
    for (const [id, resource, ext] of [["r1", "orders", "fictif-order-001"], ["r2", "customers", "fictif-customer-001"]])
      await db.$executeRawUnsafe(`INSERT INTO connector_staged_records(id,"companyId","connectorKey",resource,"externalId","payloadHash",payload,"firstRunId","lastRunId","updatedAt") VALUES ('${id}','coA','shopify','${resource}','${ext}','${HASH}','{"fictitious":true}','runA','runA',now())`)

    const center = await loadConnectorCenter(db, "coA")
    assert.deepEqual(center.connectors.map((c) => c.def.key), ["google_calendar", "slack", "shopify", "mailchimp"], "Stripe et les autres ne sont plus listés")
    const shop = center.connectors.find((c) => c.def.key === "shopify")!
    assert.equal(shop.mode, "DISABLED")
    assert.equal(shop.hasWatermark, false)
    assert.deepEqual(shop.staged, { orders: 0, customers: 0 }, "éléments fictifs non comptés")
    assert.deepEqual(shop.runs, [], "exécutions simulées non affichées")
    assert.deepEqual(await listStagedRecords(db, "coA", "shopify", 200), [], "éléments fictifs non listés")
    assert.equal((await svc.readConnectorSetting(db, A, "shopify"))?.mode, "DISABLED")
    assert.deepEqual(await svc.resetConnectorWatermark(db, A, "shopify"), { ok: false, error: CONNECTOR_ERRORS.notLive })
  })
  it("désactivation explicite du vestige : mode DISABLED en base, curseur fictif effacé, audit", async () => {
    ok(await svc.setConnectorMode(db, A, "shopify", "DISABLED"))
    const s = await db.connectorSetting.findUniqueOrThrow({ where: { id: "legA" }, select: { mode: true, watermark: true } })
    assert.deepEqual(s, { mode: "DISABLED", watermark: null })
    assert.equal(await db.historyLog.count({ where: { companyId: "coA", entityType: "ConnectorSetting", entityId: "legA" } }), 1)
    assert.deepEqual(await svc.setConnectorMode(db, A, "shopify", "DISABLED"), { ok: false, error: CONNECTOR_ERRORS.sameMode })
  })
  it("un élément réel (identifiant sans préfixe fictif) reste compté et listé ; isolation entre entreprises", async () => {
    // La base n'admet un élément que sous un réglage actif : on repasse par la valeur historique, en SQL direct seulement.
    await db.$executeRawUnsafe(`UPDATE connector_settings SET mode = 'SIMULATION' WHERE id = 'legA'`)
    await db.$executeRawUnsafe(`INSERT INTO connector_staged_records(id,"companyId","connectorKey",resource,"externalId","payloadHash",payload,"firstRunId","lastRunId","updatedAt") VALUES ('r3','coA','shopify','orders','5001','${"b".repeat(64)}','{"number":"#5001"}','runA','runA',now())`)
    const a = await loadConnectorCenter(db, "coA"), b = await loadConnectorCenter(db, "coB")
    assert.deepEqual(a.connectors.find((c) => c.def.key === "shopify")!.staged, { orders: 1, customers: 0 })
    assert.deepEqual((await listStagedRecords(db, "coA", "shopify", 200)).map((r) => r.externalId), ["5001"])
    assert.deepEqual(b.connectors.find((c) => c.def.key === "shopify")!.staged, { orders: 0, customers: 0 }, "rien de A chez B")
    assert.deepEqual(await listStagedRecords(db, "coB", "shopify", 200), [])
    assert.deepEqual(await svc.setConnectorMode(db, B, "shopify", "DISABLED"), { ok: false, error: CONNECTOR_ERRORS.sameMode }, "réglage propre à chaque entreprise")
  })
})

describe("garanties de la base", () => {
  it("journal des synchronisations immuable ; réglage et zone de transit jamais supprimés ; LIVE gardé", async () => {
    await assert.rejects(db.$executeRawUnsafe(`UPDATE connector_sync_runs SET received = 0`), /lot F history immutable/)
    await assert.rejects(db.$executeRawUnsafe(`DELETE FROM connector_sync_runs`), /lot F history immutable/)
    await assert.rejects(db.$executeRawUnsafe(`DELETE FROM connector_settings`), /connector setting cannot be deleted/)
    await assert.rejects(db.$executeRawUnsafe(`DELETE FROM connector_staged_records`), /staged record cannot be deleted/)
    await assert.rejects(db.$executeRawUnsafe(`UPDATE connector_settings SET mode = 'LIVE'`), /connector_settings_live_check|live mode requires/)
    await assert.rejects(db.$executeRawUnsafe(`UPDATE connector_settings SET mode = 'REAL'`), /invalid input value for enum/)
    await assert.rejects(db.$executeRawUnsafe(`INSERT INTO connector_settings(id,"companyId","connectorKey",mode,"changedById","changedAt") VALUES ('x','coA','hubspot','DISABLED','uA',now())`), /connector_settings_values_check/)
    await assert.rejects(db.$executeRawUnsafe(`INSERT INTO connector_staged_records(id,"companyId","connectorKey",resource,"externalId","payloadHash",payload,"firstRunId","lastRunId","updatedAt") VALUES ('x','coB','mailchimp','contacts','e','${HASH}','{}','r','r',now())`), /connector is not in simulation or live mode/)
    // Un échec journalisé sans code est refusé ; avec un code de la liste fermée, rien reçu, curseur inchangé : admis.
    await assert.rejects(db.$executeRawUnsafe(`INSERT INTO connector_sync_runs(id,"companyId","settingId","connectorKey",mode,status,"triggeredById","startedAt","finishedAt","errorCode") VALUES ('rx','coA','legA','shopify','SIMULATION','FAILED','uA',now(),now(),NULL)`), /connector_sync_runs_values_check/)
    await db.$executeRawUnsafe(`INSERT INTO connector_sync_runs(id,"companyId","settingId","connectorKey",mode,status,"triggeredById","startedAt","finishedAt","watermarkBefore","watermarkAfter","errorCode") VALUES ('rok','coA','legA','shopify','SIMULATION','FAILED','uA',now(),now(),'w','w','SOURCE_UNAVAILABLE')`)
    for (const [id, cols, vals] of [
      ["rk1", `"errorCode"`, `'UNKNOWN_CODE'`],
      ["rk2", `"errorCode",received,created`, `'SOURCE_UNAVAILABLE',1,1`],
      ["rk3", `"errorCode","watermarkBefore","watermarkAfter"`, `'SOURCE_UNAVAILABLE','a','b'`],
    ]) await assert.rejects(db.$executeRawUnsafe(`INSERT INTO connector_sync_runs(id,"companyId","settingId","connectorKey",mode,status,"triggeredById","startedAt","finishedAt",${cols}) VALUES ('${id}','coA','legA','shopify','SIMULATION','FAILED','uA',now(),now(),${vals})`), /connector_sync_runs_values_check/, id)
    await assert.rejects(db.$executeRawUnsafe(`INSERT INTO connector_sync_runs(id,"companyId","settingId","connectorKey",mode,status,"triggeredById","startedAt","finishedAt","errorCode") VALUES ('rk4','coA','legA','shopify','SIMULATION','SUCCEEDED','uA',now(),now(),'SOURCE_UNAVAILABLE')`), /connector_sync_runs_values_check/)
    await assert.rejects(db.$executeRawUnsafe(`UPDATE connector_settings SET "connectorKey" = 'stripe' WHERE id = 'legA'`), /identity immutable/)
  })
  it("AUCUN appel réseau pendant tout le fichier", () => {
    assert.equal(networkCalls, 0)
  })
})
