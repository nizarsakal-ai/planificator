import { NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { assertCronBearerAuth } from "@/lib/cron/assert-cron-bearer-auth"
import { getObjectStorage, type ObjectStorage } from "@/lib/storage/object-storage"
import { CloudinaryBackfillSource } from "@/lib/storage/backfill/cloudinary-source"
import { PrismaBackfillRepository } from "@/lib/storage/backfill/prisma-repository"
import {
  BACKFILL_LOG_PREFIX,
  formatBackfillLog,
  getBackfillMode,
  runFileStorageBackfill,
  type BackfillLimits,
} from "@/lib/storage/backfill/service"
import type { BackfillRepository, BackfillSource } from "@/lib/storage/backfill/types"

// Copie des fichiers Cloudinary existants vers OVH, par lots (au plus 25 fichiers ou ~40 s par passage), toutes les
// 10 minutes. Protégé par CRON_SECRET. Sans FILE_STORAGE_BACKFILL_MODE (ou "off"), ne fait rien. Rien n'est jamais
// supprimé chez Cloudinary. Une ligne de journal par passage, sans adresse ni secret (voir service.ts).
// Région : celle de tout le projet (vercel.json, fra1), proche de la base et d'OVH Gravelines.
export const runtime = "nodejs"
export const dynamic = "force-dynamic"
export const maxDuration = 120

interface FileStorageBackfillRouteDeps {
  repo?: BackfillRepository
  source?: BackfillSource
  target?: () => ObjectStorage
  env?: Record<string, string | undefined>
  limits?: Partial<BackfillLimits>
}

export async function GET(req: Request, _context?: unknown, deps: FileStorageBackfillRouteDeps = {}) {
  const unauthorized = assertCronBearerAuth(req)
  if (unauthorized) return unauthorized
  const headers = { "Cache-Control": "private, no-store" }
  const mode = getBackfillMode(deps.env)
  try {
    const summary = await runFileStorageBackfill({
      mode,
      repo: deps.repo ?? new PrismaBackfillRepository(prisma),
      source: deps.source ?? new CloudinaryBackfillSource(),
      target: deps.target ?? getObjectStorage,
      limits: deps.limits,
    })
    console.info(formatBackfillLog(summary))
    return NextResponse.json(summary, { status: summary.status === "FAILED" ? 500 : 200, headers })
  } catch (error) {
    console.error(`${BACKFILL_LOG_PREFIX} ${JSON.stringify({
      mode,
      status: "FAILED",
      error: "UNEXPECTED",
      name: error instanceof Error ? error.name : typeof error,
    })}`)
    return NextResponse.json({ code: "SERVER_ERROR" }, { status: 500, headers })
  }
}
