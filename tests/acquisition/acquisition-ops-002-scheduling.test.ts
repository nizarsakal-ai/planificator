/**
 * PLAN-ACQ-OPS-002 — vercel.json Hobby-safe + routes + doc scheduling externe.
 */
import assert from "node:assert/strict"
import { existsSync, readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { describe, it } from "node:test"
import { fileURLToPath } from "node:url"

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "../..")

interface VercelCron {
  path: string
  schedule: string
}

interface VercelJson {
  crons: VercelCron[]
}

const BOOKING_ONLY: Record<string, string> = {
  "/api/cron/chantiers": "0 5 * * *",
  "/api/cron/gmail-scan": "30 * * * *",
}

const ACQUISITION_PATHS = [
  "/api/cron/acquisition-gmail-sync",
  "/api/cron/acquisition-attachment-download",
  "/api/cron/acquisition-attachment-recovery",
  "/api/cron/acquisition-orchestrator",
] as const

const ACQUISITION_ROUTES = [
  "src/app/api/cron/acquisition-gmail-sync/route.ts",
  "src/app/api/cron/acquisition-attachment-download/route.ts",
  "src/app/api/cron/acquisition-attachment-recovery/route.ts",
  "src/app/api/cron/acquisition-orchestrator/route.ts",
] as const

const DOC = "docs/acquisition-ops-002-scheduling.md"

describe("PLAN-ACQ-OPS-002 vercel.json (Hobby-safe)", () => {
  const config = JSON.parse(readFileSync(join(ROOT, "vercel.json"), "utf8")) as VercelJson

  // Le plan Hobby d'origine n'autorisait que deux crons ; le projet a depuis d'autres tâches planifiées. Ce test garde
  // ce qui compte encore : les deux crons Booking/chantiers inchangés, et l'Acquisition planifiée uniquement par
  // l'orchestrateur (une fois par heure, depuis e619b7ed), jamais par ses étapes une à une.
  it("garde les deux crons Booking/chantiers à l'identique", () => {
    assert.ok(Array.isArray(config.crons))
    const byPath = Object.fromEntries(config.crons.map((c) => [c.path, c.schedule]))
    for (const [path, schedule] of Object.entries(BOOKING_ONLY)) {
      assert.equal(byPath[path], schedule, `cron inchangé: ${path}`)
    }
  })

  it("planifie l'Acquisition par l'orchestrateur seul, une fois par heure", () => {
    const paths = config.crons.map((c) => c.path)
    for (const path of ACQUISITION_PATHS) {
      if (path === "/api/cron/acquisition-orchestrator") continue
      assert.equal(paths.includes(path), false, `étape Acquisition jamais planifiée seule: ${path}`)
    }
    const orchestrator = config.crons.filter((c) => c.path === "/api/cron/acquisition-orchestrator")
    assert.equal(orchestrator.length, 1)
    assert.equal(orchestrator[0].schedule, "0 * * * *")
  })

  it("n’introduit pas de doublon de path", () => {
    const paths = config.crons.map((c) => c.path)
    assert.equal(new Set(paths).size, paths.length)
  })
})

describe("PLAN-ACQ-OPS-002 routes Acquisition", () => {
  for (const rel of ACQUISITION_ROUTES) {
    it(`${rel} existe et exporte maxDuration = 300`, () => {
      const abs = join(ROOT, rel)
      assert.equal(existsSync(abs), true, `route manquante: ${rel}`)
      const src = readFileSync(abs, "utf8")
      assert.match(src, /export const maxDuration = 300\b/)
    })
  }
})

describe("PLAN-ACQ-OPS-002 documentation scheduling externe", () => {
  const doc = readFileSync(join(ROOT, DOC), "utf8")

  it("documente Vercel Hobby et les fréquences cibles externes", () => {
    assert.match(doc, /Vercel Hobby/i)
    assert.match(doc, /\*\/15 \* \* \* \*/)
    assert.match(doc, /5,20,35,50 \* \* \* \*/)
    assert.match(doc, /40 \* \* \* \*/)
    assert.match(doc, /Raspberry Pi|ordonnanceur externe/i)
  })

  it("ne présente pas le scheduler externe comme déjà configuré", () => {
    assert.doesNotMatch(doc, /scheduler externe (est|déjà) (configuré|actif|déployé)/i)
    assert.match(doc, /non configuré|pas encore|non réalisée|Aucun cron Acquisition n’est actif/i)
  })
})
