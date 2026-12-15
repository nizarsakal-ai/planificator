-- Planificator — application manuelle de la migration 20261229090000_accommodation_cost_cancellation (base « planificator_staging », rôle neondb_owner).
-- Tout-ou-rien. Refuse de s'exécuter hors de la base planificator_staging, si la migration est déjà appliquée, ou si 20261228090000_hr_signature_due_date manque.
-- Effet : deux colonnes facultatives accommodations.totalPriceCents et accommodations.freeCancellationUntil. Aucune ligne modifiée.
BEGIN;
DO $guard$ BEGIN
  IF current_database() <> 'planificator_staging' THEN
    RAISE EXCEPTION 'Mauvaise base (%) : ce script ne vise que planificator_staging.', current_database();
  END IF;
  IF EXISTS (SELECT 1 FROM _prisma_migrations WHERE migration_name = '20261229090000_accommodation_cost_cancellation' AND finished_at IS NOT NULL AND rolled_back_at IS NULL) THEN
    RAISE EXCEPTION 'Migration 20261229090000_accommodation_cost_cancellation déjà appliquée : rien à faire.';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM _prisma_migrations WHERE migration_name = '20261228090000_hr_signature_due_date' AND finished_at IS NOT NULL AND rolled_back_at IS NULL) THEN
    RAISE EXCEPTION 'Migration préalable 20261228090000_hr_signature_due_date absente.';
  END IF;
END $guard$;

ALTER TABLE "accommodations" ADD COLUMN "totalPriceCents" INTEGER;
ALTER TABLE "accommodations" ADD COLUMN "freeCancellationUntil" DATE;

INSERT INTO _prisma_migrations (id, checksum, finished_at, migration_name, logs, rolled_back_at, started_at, applied_steps_count)
VALUES (gen_random_uuid()::text, '37dd65eb808b114cf1d913d160d66f643721250460a35ce0e01ae811d72a9db7', now(), '20261229090000_accommodation_cost_cancellation', NULL, NULL, now(), 1);
COMMIT;
