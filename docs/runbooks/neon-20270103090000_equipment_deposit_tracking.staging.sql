-- Planificator — application manuelle de la migration 20270103090000_equipment_deposit_tracking (base « planificator_staging », rôle neondb_owner).
-- Tout-ou-rien. Refuse de s'exécuter hors de la base planificator_staging, si la migration est déjà appliquée, ou si 20270102090000_worksite_status_cancelled manque.
-- Effet : cinq colonnes facultatives (vides) et une contrainte sur "equipment_bookings" (suivi des cautions). Aucune ligne modifiée.
-- checksum = SHA-256 du fichier de migration.
BEGIN;
DO $guard$ BEGIN
  IF current_database() <> 'planificator_staging' THEN
    RAISE EXCEPTION 'Mauvaise base (%) : ce script ne vise que planificator_staging.', current_database();
  END IF;
  IF EXISTS (SELECT 1 FROM _prisma_migrations WHERE migration_name = '20270103090000_equipment_deposit_tracking' AND finished_at IS NOT NULL AND rolled_back_at IS NULL) THEN
    RAISE EXCEPTION 'Migration 20270103090000_equipment_deposit_tracking déjà appliquée : rien à faire.';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM _prisma_migrations WHERE migration_name = '20270102090000_worksite_status_cancelled' AND finished_at IS NOT NULL AND rolled_back_at IS NULL) THEN
    RAISE EXCEPTION 'Migration préalable 20270102090000_worksite_status_cancelled absente.';
  END IF;
END $guard$;

ALTER TABLE "equipment_bookings"
  ADD COLUMN "depositReceivedOn" DATE,
  ADD COLUMN "depositMethod" TEXT,
  ADD COLUMN "depositSettledOn" DATE,
  ADD COLUMN "depositRetainedCents" INTEGER,
  ADD COLUMN "depositRetainedReason" TEXT;

ALTER TABLE "equipment_bookings" ADD CONSTRAINT "equipment_bookings_deposit_check" CHECK (
  ("depositReceivedOn" IS NULL AND "depositMethod" IS NULL AND "depositSettledOn" IS NULL
    AND "depositRetainedCents" IS NULL AND "depositRetainedReason" IS NULL)
  OR ("depositReceivedOn" IS NOT NULL AND "depositCents" IS NOT NULL AND "depositCents" > 0
    AND "depositMethod" IS NOT NULL AND "depositMethod" IN ('CHECK', 'CARD', 'TRANSFER', 'CASH')
    AND (
      ("depositSettledOn" IS NULL AND "depositRetainedCents" IS NULL AND "depositRetainedReason" IS NULL)
      OR ("depositSettledOn" IS NOT NULL AND "depositSettledOn" >= "depositReceivedOn" AND "depositRetainedCents" IS NOT NULL
        AND (("depositRetainedCents" = 0 AND "depositRetainedReason" IS NULL)
          OR ("depositRetainedCents" > 0 AND "depositRetainedCents" <= "depositCents"
            AND "depositRetainedReason" IS NOT NULL AND length(btrim("depositRetainedReason")) BETWEEN 1 AND 500)))
    ))
);

INSERT INTO _prisma_migrations (id, checksum, finished_at, migration_name, logs, rolled_back_at, started_at, applied_steps_count)
VALUES (gen_random_uuid()::text, 'bf3b4bd4b032e52505c04f39baf1bdbfb4f74c4fbaa00ce22924dde60eb96a89', now(), '20270103090000_equipment_deposit_tracking', NULL, NULL, now(), 1);
COMMIT;
