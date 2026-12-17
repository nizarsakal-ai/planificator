import { z } from "zod"
import { assertMutationOrigin } from "@/lib/http/request-origin"
import { hrDb, hrIdentity, hrOperator } from "@/lib/hr-documents/runtime"
import { boundedJson, hrHttp, hrJson } from "@/lib/hr-documents/http"
import { resolveHrDriveAccess } from "@/lib/hr-documents/drive-access"
import { GooglePrivateDrive } from "@/lib/hr-documents/drive"
import { migrateBatch, migrationState } from "@/lib/hr-documents/ovh-migration"
import { getObjectStorage } from "@/lib/storage/object-storage"
export const runtime = "nodejs"
export const dynamic = "force-dynamic"
export const maxDuration = 60

/** État du coffre RH (Google ou OVH) : réservé aux habilités CONFIGURE. */
export async function GET() { return hrHttp(async () => {
  const identity = await hrIdentity(); await hrOperator(identity, "CONFIGURE")
  return hrJson(await migrationState(hrDb(), identity.companyId))
}) }

/** Un lot de recopie Google Drive → OVH ; la bascule se fait seule à la fin d'un passage sans échec. */
export async function POST(request: Request) { return hrHttp(async () => {
  const identity = await hrIdentity(); assertMutationOrigin(request); await hrOperator(identity, "CONFIGURE")
  const input = z.object({ after: z.string().regex(/^[A-Za-z0-9_-]{1,128}$/).optional(), failedSoFar: z.number().int().min(0).max(100000) }).strict()
    .parse(await boundedJson(request))
  const db = hrDb()
  return hrJson(await migrateBatch(db, {
    companyId: identity.companyId, actorId: identity.userId, after: input.after, failedSoFar: input.failedSoFar,
    google: async () => { const a = await resolveHrDriveAccess(db, identity.companyId); return new GooglePrivateDrive(a.token, a.accountEmail) },
    storage: getObjectStorage(),
  }))
}) }
