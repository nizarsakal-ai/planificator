/**
 * Cautions du matériel : lecture et écritures. L'appelant a vérifié l'accès (administrateur, société de la session).
 * Chaque écriture est conditionnée à l'état lu (deux clics simultanés n'en font qu'un) et laisse une trace.
 */
import type { Prisma, PrismaClient } from "@prisma/client"
import { formatEuro } from "@/lib/billing/money"
import { serverNow } from "@/lib/billing/clock"
import { EQUIPMENT_ERRORS, parisToday, type Plan } from "./equipment.core"
import type { EquipmentResult, EquipmentServiceContext } from "./equipment.service"
import { DEPOSIT_METHODS, depositState, planDepositAmount, planDepositReceive, planDepositSettle, type DepositFields, type DepositMethod, type DepositState } from "./deposit.core"

type Db = PrismaClient
const euro = (cents: number) => formatEuro(BigInt(cents))
const FIELDS = { id: true, status: true, worksiteId: true, depositCents: true, depositReceivedOn: true, depositSettledOn: true, depositRetainedCents: true, equipment: { select: { number: true } } } as const

async function change<T>(
  db: Db, ctx: EquipmentServiceContext, bookingId: string,
  plan: (b: DepositFields) => Plan<T>,
  write: (value: T, b: DepositFields) => { data: Prisma.EquipmentBookingUpdateManyMutationInput; detail: string },
): Promise<EquipmentResult> {
  return db.$transaction(async (tx): Promise<EquipmentResult> => {
    const b = await tx.equipmentBooking.findFirst({ where: { id: bookingId, companyId: ctx.companyId }, select: FIELDS })
    if (!b) return { ok: false, error: EQUIPMENT_ERRORS.notFound }
    const p = plan(b)
    if (!p.ok) return p
    const { data, detail } = write(p.value, b)
    const r = await tx.equipmentBooking.updateMany({
      where: { id: b.id, companyId: ctx.companyId, status: b.status, depositCents: b.depositCents, depositReceivedOn: b.depositReceivedOn, depositSettledOn: b.depositSettledOn },
      data,
    })
    if (r.count !== 1) return { ok: false, error: EQUIPMENT_ERRORS.conflict }
    await tx.historyLog.create({
      data: { companyId: ctx.companyId, actorId: ctx.userId, worksiteId: b.worksiteId, action: "UPDATED", entityType: "EquipmentBooking", entityId: b.id, detail: `Caution de ${b.equipment.number} : ${detail}` },
    })
    return { ok: true, value: undefined }
  })
}

export const setDepositAmount = (db: Db, ctx: EquipmentServiceContext, bookingId: string, cents: number | null) =>
  change(db, ctx, bookingId, (b) => planDepositAmount(b, cents), (value) => ({ data: { depositCents: value }, detail: value === null ? "retirée" : `${euro(value)} demandés` }))

export const receiveDeposit = (db: Db, ctx: EquipmentServiceContext, bookingId: string, input: { method: string; on: Date }, now: Date = serverNow()) =>
  change(db, ctx, bookingId, (b) => planDepositReceive(b, input.method, input.on, parisToday(now)), (v, b) => ({
    data: { depositReceivedOn: v.on, depositMethod: v.method }, detail: `${euro(b.depositCents!)} reçus (${DEPOSIT_METHODS[v.method].toLowerCase()})`,
  }))

/** Correction d'une réception notée par erreur. */
export const cancelDepositReceipt = (db: Db, ctx: EquipmentServiceContext, bookingId: string) =>
  change(db, ctx, bookingId, (b): Plan<null> => (b.depositReceivedOn && !b.depositSettledOn ? { ok: true, value: null } : { ok: false, error: "Cette caution n'est pas détenue." }), () => ({
    data: { depositReceivedOn: null, depositMethod: null }, detail: "réception annulée (erreur de saisie)",
  }))

export const settleDeposit = (db: Db, ctx: EquipmentServiceContext, bookingId: string, input: { retainedCents: number; reason: string; on: Date }, now: Date = serverNow()) =>
  change(db, ctx, bookingId, (b) => planDepositSettle(b, input, parisToday(now)), (v, b) => ({
    data: { depositSettledOn: v.on, depositRetainedCents: v.retainedCents, depositRetainedReason: v.reason },
    detail: v.retainedCents === 0 ? `${euro(b.depositCents!)} rendus en totalité` : `${euro(v.retainedCents)} retenus sur ${euro(b.depositCents!)} — ${v.reason}`,
  }))

export interface DepositRow {
  id: string; state: DepositState; cents: number; startAt: Date; endAt: Date; returnedAt: Date | null
  receivedOn: Date | null; method: DepositMethod | null; settledOn: Date | null; retainedCents: number; reason: string | null
  equipment: { id: string; number: string; name: string }; worksite: { id: string; name: string } | null; clientName: string | null
}
const ORDER: Record<DepositState, number> = { TO_RETURN: 0, TO_RECEIVE: 1, HELD: 2, RETAINED: 3, RETURNED: 3 }

/** Toutes les cautions en cours ; les soldées, des plus récentes aux plus anciennes (100 au plus). */
export async function listDeposits(db: Db, companyId: string): Promise<{ open: DepositRow[]; settled: DepositRow[]; heldCents: number; toReturn: number }> {
  const select = {
    id: true, status: true, startAt: true, endAt: true, returnedAt: true, depositCents: true, depositReceivedOn: true, depositMethod: true, depositSettledOn: true,
    depositRetainedCents: true, depositRetainedReason: true, equipment: { select: { id: true, number: true, name: true } },
    worksite: { select: { id: true, name: true, client: { select: { name: true } } } },
  } as const
  const base = { companyId, depositCents: { gt: 0 } }
  const [openRows, settledRows] = await Promise.all([
    db.equipmentBooking.findMany({ where: { ...base, depositSettledOn: null, OR: [{ depositReceivedOn: { not: null } }, { status: { in: ["RESERVED", "CHECKED_OUT"] } }] }, select, orderBy: { startAt: "asc" }, take: 1_000 }),
    db.equipmentBooking.findMany({ where: { ...base, depositSettledOn: { not: null } }, select, orderBy: [{ depositSettledOn: "desc" }, { updatedAt: "desc" }], take: 100 }),
  ])
  const row = (b: (typeof openRows)[number]): DepositRow[] => {
    const state = depositState(b)
    return state ? [{
      id: b.id, state, cents: b.depositCents!, startAt: b.startAt, endAt: b.endAt, returnedAt: b.returnedAt, receivedOn: b.depositReceivedOn,
      method: b.depositMethod as DepositMethod | null, settledOn: b.depositSettledOn, retainedCents: b.depositRetainedCents ?? 0, reason: b.depositRetainedReason,
      equipment: b.equipment, worksite: b.worksite ? { id: b.worksite.id, name: b.worksite.name } : null, clientName: b.worksite?.client.name ?? null,
    }] : []
  }
  const open = openRows.flatMap(row).sort((a, b) => ORDER[a.state] - ORDER[b.state] || a.startAt.getTime() - b.startAt.getTime())
  return {
    open, settled: settledRows.flatMap(row),
    heldCents: open.filter((r) => r.receivedOn).reduce((s, r) => s + r.cents, 0), toReturn: open.filter((r) => r.state === "TO_RETURN").length,
  }
}

/** Cautions reçues dont le matériel est rentré ou la réservation annulée. */
export const countDepositsToReturn = (db: Db, companyId: string) =>
  db.equipmentBooking.count({ where: { companyId, depositReceivedOn: { not: null }, depositSettledOn: null, status: { in: ["RETURNED", "CANCELLED"] } } })

/** Réservations en cours sans caution, pour en ajouter une après coup. */
export const bookingsWithoutDeposit = (db: Db, companyId: string) =>
  db.equipmentBooking.findMany({
    where: { companyId, status: { in: ["RESERVED", "CHECKED_OUT"] }, OR: [{ depositCents: null }, { depositCents: 0 }] },
    select: { id: true, startAt: true, equipment: { select: { number: true, name: true } }, worksite: { select: { name: true } } }, orderBy: { startAt: "asc" }, take: 200,
  })

/** Montant encore détenu pour une réservation, ou null. */
export async function heldDepositCents(db: Db, ctx: EquipmentServiceContext, bookingId: string): Promise<number | null> {
  const b = await db.equipmentBooking.findFirst({ where: { id: bookingId, companyId: ctx.companyId, depositReceivedOn: { not: null }, depositSettledOn: null }, select: { depositCents: true } })
  return b?.depositCents ?? null
}
