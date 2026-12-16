-- Planificator — application manuelle de la migration 20270102090000_worksite_status_cancelled (base « planificator_staging », rôle neondb_owner).
-- Tout-ou-rien. Refuse de s'exécuter hors de la base planificator_staging, si la migration est déjà appliquée, ou si
-- 20270101090000_hr_hours_annual_quota manque.
-- Effet : valeur CANCELLED (« Annulé ») ajoutée au type "WorksiteStatus". Aucune table, colonne ni ligne modifiée.
-- checksum = SHA-256 du fichier de migration.
BEGIN;
DO $guard$ BEGIN
  IF current_database() <> 'planificator_staging' THEN
    RAISE EXCEPTION 'Mauvaise base (%) : ce script ne vise que planificator_staging.', current_database();
  END IF;
  IF EXISTS (SELECT 1 FROM _prisma_migrations WHERE migration_name = '20270102090000_worksite_status_cancelled' AND finished_at IS NOT NULL AND rolled_back_at IS NULL) THEN
    RAISE EXCEPTION 'Migration 20270102090000_worksite_status_cancelled déjà appliquée : rien à faire.';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM _prisma_migrations WHERE migration_name = '20270101090000_hr_hours_annual_quota' AND finished_at IS NOT NULL AND rolled_back_at IS NULL) THEN
    RAISE EXCEPTION 'Migration préalable 20270101090000_hr_hours_annual_quota absente.';
  END IF;
END $guard$;

ALTER TYPE "WorksiteStatus" ADD VALUE IF NOT EXISTS 'CANCELLED';

INSERT INTO _prisma_migrations (id, checksum, finished_at, migration_name, logs, rolled_back_at, started_at, applied_steps_count)
VALUES (gen_random_uuid()::text, 'b6f9d5438f18ea7b55ea1dc15f2a65a825b07133e9b553d5a56d10b2bbfc59f4', now(), '20270102090000_worksite_status_cancelled', NULL, NULL, now(), 1);
COMMIT;
