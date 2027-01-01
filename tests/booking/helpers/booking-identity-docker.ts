// Banc PostgreSQL natif. Aucun déplacement dans prisma/migrations et aucun conteneur préexistant réutilisé.
import assert from "node:assert/strict"
import { execFileSync, spawnSync } from "node:child_process"
import { copyFileSync, mkdirSync, mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { setTimeout as sleep } from "node:timers/promises"
import { checkBookingMigration, history, position, root, target, type Scenario } from "./booking-identity-cases"

function docker(...args: string[]) {
  return execFileSync("docker", args, { encoding: "utf8", timeout: 60000, stdio: ["ignore", "pipe", "pipe"] }).trim()
}

export function prepareHistory(dir: string, names: string[]) {
  const migrations = join(dir, "migrations")
  for (const name of names) {
    assert.ok(history.includes(name))
    mkdirSync(join(migrations, name))
    copyFileSync(join(root, name, "migration.sql"), join(migrations, name, "migration.sql"))
  }
}

// La transaction SQL peut masquer le RAISE initial dans Prisma (25P02).
// Une seule erreur métier, émise lors de cet essai sur sa base jetable, est recevable.
export function bookingDiagnostic(before: string, after: string, scenario: Scenario) {
  assert.ok(after.startsWith(before), "Journal PostgreSQL incomplet")
  const errors = after.slice(before.length).split(/\r?\n/)
    .filter(line => /\bERROR:\s+BKG-FINAL-2:/.test(line))
  assert.equal(errors.length, 1, "Diagnostic Booking absent ou multiple")
  const id = scenario === "B" ? "p_hist" : "p_amb"
  assert.ok(errors[0].includes(id), "Le refus doit viser la ligne injectée")
  return errors[0]
}

export async function dockerScenario(scenario: Scenario) {
  assert.equal(process.env.BOOKING_IDENTITY_MIGRATION_PG, "1")
  assert.ok(position > 0)
  assert.ok(!process.env.DOCKER_HOST || process.env.DOCKER_HOST.startsWith("unix://"))
  const endpoint = docker("context", "inspect", "--format", "{{.Endpoints.docker.Host}}")
  assert.match(endpoint, /^unix:\/\//)
  const runId = process.env.BOOKING_DOCKER_RUN_ID
  if (runId !== undefined) assert.ok(/^[a-f0-9]{32}$/.test(runId))
  const labels = runId === undefined ? [] : ["--label", "planificator.v2.recette=" + runId]
  const image = process.env.BOOKING_POSTGRES_IMAGE_ID
  assert.ok(image && /^sha256:[0-9a-f]{64}$/.test(image), "Identifiant immuable de l’image PostgreSQL 16 requis")
  assert.equal(docker("image", "inspect", "--format", "{{.Id}}", image), image)
  console.info("Booking PostgreSQL 16", image)
  const dir = mkdtempSync(join(tmpdir(), "booking-identity-"))
  let id: string | undefined
  try {
    const staged = join(dir, "migrations")
    mkdirSync(staged)
    copyFileSync(join(root, "..", "schema.prisma"), join(dir, "schema.prisma"))
    copyFileSync(join(root, "migration_lock.toml"), join(staged, "migration_lock.toml"))
    prepareHistory(dir, history.slice(0, position))
    // Données en mémoire : aucun volume Docker créé. `timeout` arrête le serveur après 30 min si le test est interrompu.
    const instance = docker("run", "-d", "--rm", "--pull=never", ...labels, "--publish", "127.0.0.1::5432",
      "--tmpfs", "/var/lib/postgresql/data", "--entrypoint", "timeout",
      "-e", "POSTGRES_USER=test", "-e", "POSTGRES_PASSWORD=test", "-e", "POSTGRES_DB=planificator_mig",
      image, "-s", "INT", "1800", "docker-entrypoint.sh", "postgres")
    assert.match(instance, /^[0-9a-f]{64}$/)
    id = instance
    const binding = docker("port", instance, "5432/tcp")
    const port = /^127\.0\.0\.1:(\d+)$/.exec(binding)?.[1]
    assert.ok(port && Number(port) > 1024 && Number(port) <= 65535)
    const user = ["-U", "test", "-d", "planificator_mig"]
    const sql = (query: string) => docker("exec", instance, "psql", "-X", "-qAt", "-v", "ON_ERROR_STOP=1", ...user, "-c", query)
    let ready = false
    for (let i = 0; i < 80; i++) {
      try {
        docker("exec", instance, "pg_isready", "-h", "127.0.0.1", ...user)
        ready = true
        break
      } catch { await sleep(500) }
    }
    assert.ok(ready, "PostgreSQL jetable indisponible")
    assert.equal(sql("SELECT current_setting('server_version_num')::int / 10000"), "16")
    const migrate = (...args: string[]) => {
      const result = spawnSync(join(process.cwd(), "node_modules/.bin/prisma"), ["migrate", ...args,
        "--schema", join(dir, "schema.prisma")], {
        cwd: dir, timeout: 180000, encoding: "utf8", env: {
          NODE_ENV: "test", PATH: process.env.PATH, HOME: dir, TMPDIR: dir, CHECKPOINT_DISABLE: "1",
          PRISMA_HIDE_UPDATE_MESSAGE: "1", DATABASE_URL: "postgresql://test:test@127.0.0.1:" + port + "/planificator_mig",
        },
      })
      if (result.error) throw result.error
      if (result.status !== 0) throw new Error(result.stderr + "\n" + result.stdout)
    }
    const serverLog = () => {
      // Docker sépare stdout et stderr. PostgreSQL écrit ses erreurs sur stderr.
      const log = spawnSync("docker", ["logs", instance], { encoding: "utf8", timeout: 30000 })
      if (log.error) throw log.error
      assert.equal(log.status, 0)
      return log.stderr
    }
    const applied = () => Number(sql('SELECT count(*) FROM "_prisma_migrations" WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL'))
    migrate("deploy")
    assert.equal(applied(), position)
    prepareHistory(dir, [target])
    await checkBookingMigration({
      async execute(query) { sql(query) },
      async lines(query) { const result = sql(query); return result ? result.split("\n") : [] },
      async migrate() {
        const before = serverLog()
        try {
          migrate("deploy")
        } catch (error) {
          // Prisma remonte parfois uniquement l'annulation. Exiger aussi le motif réel de l'échec.
          if (scenario === "A") throw error
          assert.equal(sql(`SELECT count(*) FROM "_prisma_migrations"
            WHERE migration_name='${target}' AND finished_at IS NULL AND rolled_back_at IS NULL`), "1")
          throw new Error(bookingDiagnostic(before, serverLog(), scenario))
        }
        assert.equal(applied(), position + 1)
      },
      async resolveRollback() { migrate("resolve", "--rolled-back", target) },
    }, scenario)
    if (scenario !== "B") {
      prepareHistory(dir, history.slice(position + 1))
      migrate("deploy")
      assert.equal(applied(), history.length)
    }
  } finally {
    try { if (id) docker("rm", "-fv", id) }
    finally { rmSync(dir, { recursive: true, force: true }) }
  }
}
