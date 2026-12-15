/**
 * Service du centre de connecteurs. Toute lecture et écriture est bornée par `ctx.companyId` (session). Ce module ne
 * fait AUCUN appel réseau : la lecture du service distant est faite par `src/lib/integration/connectors/live/`, qui remet
 * ici les pages déjà reçues. Les éléments reçus vont en zone de transit (`ConnectorStagedRecord`), jamais dans les
 * tables métier (devis, factures, clients).
 *
 * Deux modes seulement depuis le 05/12/2026 : DÉSACTIVÉ ou CONNEXION RÉELLE (LIVE). La simulation est retirée : une
 * ancienne ligne restée en SIMULATION est lue comme « désactivé », et son curseur fictif est effacé au changement de mode.
 */
import { randomUUID } from "node:crypto"
import { Prisma, type PrismaClient } from "@prisma/client"
import { serverNow } from "@/lib/billing/clock"
import { connectorByKey, isConnectorKey, type ConnectorKey } from "@/lib/connectors/catalog"
import {
  CONNECTOR_ERRORS, SYNC_ERROR_LABEL, checkItem, decideUpsert, effectiveMode, emptyCounts, isLiveConnectorKey,
  parseWatermark, serializeWatermark, toErrorCode, type ConnectorModeValue, type SourceItem, type SyncCounts, type SyncErrorCode,
} from "@/lib/connectors/connectors.core"

type Db = PrismaClient
type Tx = Prisma.TransactionClient
export interface ConnectorContext { companyId: string; userId: string }
export type ConnectorResult<T = undefined> = { ok: true; value: T } | { ok: false; error: string }
const MODE_LABEL = { DISABLED: "désactivé", LIVE: "connexion réelle (lecture seule)" } as const

class ConnectorFailure extends Error {
  constructor(readonly userMessage: string) { super(userMessage); this.name = "ConnectorFailure" }
}
const fail = (m: string): never => { throw new ConnectorFailure(m) }

async function audit(tx: Tx, ctx: ConnectorContext, entityId: string, detail: string) {
  await tx.historyLog.create({ data: { companyId: ctx.companyId, actorId: ctx.userId, action: "STATUS_CHANGED", entityType: "ConnectorSetting", entityId, detail } })
}
async function lockSetting(tx: Tx, ctx: ConnectorContext, key: ConnectorKey) {
  const rows = await tx.$queryRaw<{ id: string; mode: string; watermark: string | null; connectionId: string | null }[]>`
    SELECT "id", "mode"::text AS "mode", "watermark", "connectionId" FROM "connector_settings"
    WHERE "companyId" = ${ctx.companyId} AND "connectorKey" = ${key} FOR UPDATE`
  return rows[0] ?? null
}

/**
 * Change le mode : DISABLED ou LIVE. LIVE exige `opts.liveAllowed` (drapeau et identifiants
 * vérifiés par l'appelant) et un connecteur à adaptateur réel ; la base refuse LIVE sans connexion aux identifiants actifs.
 */
export async function setConnectorMode(db: Db, ctx: ConnectorContext, rawKey: string, rawMode: string, now: Date = serverNow(), opts: { liveAllowed?: boolean } = {}): Promise<ConnectorResult> {
  if (!isConnectorKey(rawKey)) return { ok: false, error: CONNECTOR_ERRORS.notFound }
  if (rawMode !== "DISABLED" && rawMode !== "LIVE") return { ok: false, error: CONNECTOR_ERRORS.mode }
  if (rawMode === "LIVE" && (!opts.liveAllowed || !isLiveConnectorKey(rawKey))) return { ok: false, error: CONNECTOR_ERRORS.liveUnavailable }
  const key = rawKey, mode: ConnectorModeValue = rawMode
  try {
    await db.$transaction(async (tx) => {
      const s = await lockSetting(tx, ctx, key)
      if (s && s.mode === mode) fail(CONNECTOR_ERRORS.sameMode)
      if (!s && mode === "DISABLED") fail(CONNECTOR_ERRORS.sameMode)
      // Vestige de simulation : son curseur désigne des données fictives, il ne doit jamais servir à une lecture réelle.
      const legacy = s?.mode === "SIMULATION"
      const id = s
        ? (await tx.connectorSetting.update({ where: { id: s.id }, data: { mode, changedById: ctx.userId, changedAt: now, ...(legacy ? { watermark: null } : {}) }, select: { id: true } })).id
        : (await tx.connectorSetting.create({ data: { companyId: ctx.companyId, connectorKey: key, mode, changedById: ctx.userId, changedAt: now }, select: { id: true } })).id
      await audit(tx, ctx, id, `Connecteur ${connectorByKey(key).label} : mode ${MODE_LABEL[mode]}`)
    })
    return { ok: true, value: undefined }
  } catch (e) {
    if (e instanceof ConnectorFailure) return { ok: false, error: e.userMessage }
    // Création concurrente du même réglage : l'unicité (entreprise, connecteur) a refusé la seconde.
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") return { ok: false, error: CONNECTOR_ERRORS.changedMeanwhile }
    // Filet de la base : LIVE sans connexion aux identifiants actifs (déclencheur connector_settings_live_guard).
    if (mode === "LIVE" && isLiveGuardViolation(e)) return { ok: false, error: CONNECTOR_ERRORS.liveUnavailable }
    throw e
  }
}

function isLiveGuardViolation(e: unknown): boolean {
  const m = e instanceof Error ? e.message : ""
  return m.includes("live mode requires an active PLATFORM_ENCRYPTED connection") || m.includes("connector_settings_live_check")
}

/** Remet le curseur à zéro (connexion réelle seulement) : la synchronisation suivante relit tout, sans rien dupliquer. */
export async function resetConnectorWatermark(db: Db, ctx: ConnectorContext, rawKey: string, now: Date = serverNow()): Promise<ConnectorResult> {
  if (!isConnectorKey(rawKey)) return { ok: false, error: CONNECTOR_ERRORS.notFound }
  const key = rawKey
  try {
    await db.$transaction(async (tx) => {
      const s = (await lockSetting(tx, ctx, key)) ?? fail(CONNECTOR_ERRORS.notLive)
      if (s.mode !== "LIVE") fail(CONNECTOR_ERRORS.notLive)
      await tx.connectorSetting.update({ where: { id: s.id }, data: { watermark: null, changedById: ctx.userId, changedAt: now } })
      await audit(tx, ctx, s.id, `Connecteur ${connectorByKey(key).label} : curseur de synchronisation réinitialisé`)
    })
    return { ok: true, value: undefined }
  } catch (e) {
    if (e instanceof ConnectorFailure) return { ok: false, error: e.userMessage }
    throw e
  }
}

export interface SyncSummary extends SyncCounts { runId: string; watermark: string | null }

/** Écrit une page d'éléments reçus en zone de transit (créé, nouvelle version ou inchangé selon l'empreinte). */
async function writeItems(tx: Tx, ctx: ConnectorContext, key: ConnectorKey, resource: string, raw: readonly SourceItem[], runId: string, counts: SyncCounts) {
  const items = raw.map(checkItem)
  const known = new Map((await tx.connectorStagedRecord.findMany({
    where: { companyId: ctx.companyId, connectorKey: key, resource, externalId: { in: items.map((i) => i.externalId) } },
    select: { id: true, externalId: true, payloadHash: true, version: true },
  })).map((k) => [k.externalId, k]))
  for (const it of items) {
    counts.received++
    const k = known.get(it.externalId)
    const d = decideUpsert(k?.payloadHash, it.hash)
    counts[d]++
    if (d === "created") {
      const c = await tx.connectorStagedRecord.create({ data: { companyId: ctx.companyId, connectorKey: key, resource, externalId: it.externalId, payload: it.data, payloadHash: it.hash, firstRunId: runId, lastRunId: runId }, select: { id: true } })
      known.set(it.externalId, { id: c.id, externalId: it.externalId, payloadHash: it.hash, version: 1 })
    } else if (d === "updated") {
      await tx.connectorStagedRecord.update({ where: { id: k!.id }, data: { payload: it.data, payloadHash: it.hash, version: k!.version + 1, lastRunId: runId } })
      known.set(it.externalId, { ...k!, payloadHash: it.hash, version: k!.version + 1 })
    }
  }
}

// ═══════════════════════════════════════════════════════════════════════════
// Connexion réelle (mode LIVE). Ce module ne fait AUCUN appel réseau et ne touche à aucun identifiant : la
// lecture du service distant est faite hors transaction par `src/lib/integration/connectors/live/`, qui remet ici les
// pages déjà reçues. L'écriture reste tout ou rien, sous verrou du réglage, avec revérification du mode et du curseur.
// ═══════════════════════════════════════════════════════════════════════════

export interface ConnectorSettingSnapshot { id: string; mode: ConnectorModeValue; watermark: string | null; connectionId: string | null }

/** Lecture sans verrou du réglage (mode, curseur, connexion liée) d'un connecteur de la société. */
export async function readConnectorSetting(db: Db, ctx: ConnectorContext, rawKey: string): Promise<ConnectorSettingSnapshot | null> {
  if (!isConnectorKey(rawKey)) return null
  const s = await db.connectorSetting.findFirst({ where: { companyId: ctx.companyId, connectorKey: rawKey }, select: { id: true, mode: true, watermark: true, connectionId: true } })
  return s ? { id: s.id, mode: effectiveMode(s.mode), watermark: s.watermark, connectionId: s.connectionId } : null
}

/** Lie (une seule fois) le réglage du connecteur à sa connexion de plateforme ; crée le réglage, désactivé, s'il manque. */
export async function linkConnectorConnection(db: Db, ctx: ConnectorContext, rawKey: string, connectionId: string, now: Date = serverNow()): Promise<ConnectorResult> {
  if (!isConnectorKey(rawKey) || !isLiveConnectorKey(rawKey)) return { ok: false, error: CONNECTOR_ERRORS.notFound }
  const key = rawKey
  try {
    await db.$transaction(async (tx) => {
      const s = await lockSetting(tx, ctx, key)
      if (s?.connectionId === connectionId) return
      if (s?.connectionId) fail(CONNECTOR_ERRORS.changedMeanwhile)
      const id = s
        ? (await tx.connectorSetting.update({ where: { id: s.id }, data: { connectionId, changedById: ctx.userId, changedAt: now }, select: { id: true } })).id
        : (await tx.connectorSetting.create({ data: { companyId: ctx.companyId, connectorKey: key, mode: "DISABLED", connectionId, changedById: ctx.userId, changedAt: now }, select: { id: true } })).id
      await audit(tx, ctx, id, `Connecteur ${connectorByKey(key).label} : connexion réelle rattachée`)
    })
    return { ok: true, value: undefined }
  } catch (e) {
    if (e instanceof ConnectorFailure) return { ok: false, error: e.userMessage }
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") return { ok: false, error: CONNECTOR_ERRORS.changedMeanwhile }
    throw e
  }
}

export interface FetchedResource { key: string; items: readonly SourceItem[]; cursor: string | null }
export interface FetchedSync { runId: string; startedAt: Date; watermarkBefore: string | null; resources: readonly FetchedResource[] }

/**
 * Enregistre une synchronisation RÉELLE déjà lue : verrou du réglage, revérification du mode LIVE et du curseur lu au
 * départ (sinon « modifié entre-temps », rien n'est écrit), écriture en zone de transit, journal, curseur. Un curseur
 * final `null` efface celui de la ressource (relecture complète à la prochaine synchronisation).
 */
export async function commitFetchedSync(db: Db, ctx: ConnectorContext, rawKey: string, fetched: FetchedSync, opts: { now?: () => Date } = {}): Promise<ConnectorResult<SyncSummary>> {
  if (!isConnectorKey(rawKey)) return { ok: false, error: CONNECTOR_ERRORS.notFound }
  const key = rawKey, def = connectorByKey(key)
  const clock = opts.now ?? serverNow
  const allowed = new Set(def.resources.map((r) => r.key))
  if (fetched.resources.some((r) => !allowed.has(r.key))) return { ok: false, error: SYNC_ERROR_LABEL.SOURCE_ITEM_INVALID }
  try {
    const value = await db.$transaction(async (tx) => {
      const s = (await lockSetting(tx, ctx, key)) ?? fail(CONNECTOR_ERRORS.notLive)
      if (s.mode !== "LIVE") fail(CONNECTOR_ERRORS.notLive)
      if (s.watermark !== fetched.watermarkBefore) fail(CONNECTOR_ERRORS.changedMeanwhile)
      const wm = parseWatermark(def, s.watermark)
      const counts = emptyCounts()
      for (const r of fetched.resources) {
        await writeItems(tx, ctx, key, r.key, r.items, fetched.runId, counts)
        if (r.cursor === null) delete wm[r.key]
        else wm[r.key] = r.cursor
      }
      const after = serializeWatermark(parseWatermark(def, serializeWatermark(wm)))
      await tx.connectorSyncRun.create({ data: { id: fetched.runId, companyId: ctx.companyId, settingId: s.id, connectorKey: key, mode: "LIVE", status: "SUCCEEDED", triggeredById: ctx.userId, startedAt: fetched.startedAt, finishedAt: clock(), watermarkBefore: s.watermark, watermarkAfter: after, ...counts } })
      await tx.connectorSetting.update({ where: { id: s.id }, data: { watermark: after } })
      await audit(tx, ctx, s.id, `Connecteur ${def.label} : synchronisation réelle (${counts.received} reçus, ${counts.created} nouveaux, ${counts.updated} modifiés, ${counts.unchanged} inchangés)`)
      return { runId: fetched.runId, watermark: after, ...counts }
    }, { timeout: 30_000 })
    return { ok: true, value }
  } catch (e) {
    if (e instanceof ConnectorFailure) return { ok: false, error: e.userMessage }
    const code = toErrorCode(e)
    await recordFailedSync(db, ctx, key, "LIVE", code, fetched.startedAt, fetched.runId, clock)
    return { ok: false, error: SYNC_ERROR_LABEL[code] }
  }
}

/** Journal d'un échec de synchronisation (à part de toute transaction annulée) : code stable seulement. */
export async function recordFailedSync(db: Db, ctx: ConnectorContext, rawKey: string, mode: "LIVE", code: SyncErrorCode, startedAt: Date, runId: string, clock: () => Date = serverNow): Promise<void> {
  if (!isConnectorKey(rawKey)) return
  try {
    const s = await db.connectorSetting.findFirst({ where: { companyId: ctx.companyId, connectorKey: rawKey }, select: { id: true, watermark: true } })
    if (s) await db.connectorSyncRun.create({ data: { id: runId, companyId: ctx.companyId, settingId: s.id, connectorKey: rawKey, mode, status: "FAILED", triggeredById: ctx.userId, startedAt, finishedAt: clock(), watermarkBefore: s.watermark, watermarkAfter: s.watermark, errorCode: code } })
  } catch (logError) {
    console.error("[connecteurs] journal d'échec non écrit", { connectorKey: rawKey, name: logError instanceof Error ? logError.name : typeof logError })
  }
}
