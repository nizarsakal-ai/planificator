import { assertSafeDisposableTestDatabaseUrl } from "../../integration/persistence/helpers/safe-test-database-url"

// Le mode Docker construit sa propre cible. Ne jamais utiliser une URL héritée dans ce mode.
export function bookingTestUrl(env: Readonly<Record<string, string | undefined>>) {
  if (env.BOOKING_IDENTITY_MIGRATION_PG === "1") return undefined
  const url = env.TEST_ACQUISITION_DATABASE_URL
  if (!url) return undefined
  assertSafeDisposableTestDatabaseUrl(url)
  const db = new URL(url)
  if (!/^postgres(?:ql)?:\/\/(?:[A-Za-z0-9._~%:-]+@)?(?:127\.0\.0\.1|\[::1\]):\d+\/[a-zA-Z0-9_-]+$/.test(url)
    || !db.port || Number(db.port) < 1 || !/(?:^|[_-])(?:test|tests|disposable|ephemeral)(?:$|[_-])/i.test(db.pathname.slice(1))) {
    throw new Error("Booking requiert une base de test sur une boucle locale numérique avec port et sans options")
  }
  return url
}
