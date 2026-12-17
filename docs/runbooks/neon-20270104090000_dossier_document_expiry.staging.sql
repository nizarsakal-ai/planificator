-- Planificator — application manuelle de la migration 20270104090000_dossier_document_expiry (base « planificator_staging », rôle neondb_owner).
-- Tout-ou-rien. Refuse de s'exécuter hors de la base planificator_staging, si la migration est déjà appliquée, ou si 20270103090000_equipment_deposit_tracking manque.
-- Effet : une colonne facultative (vide) "expiresAt" sur "hr_documents". Aucune ligne modifiée.
-- checksum = SHA-256 du fichier de migration.
BEGIN;
DO $guard$ BEGIN
  IF current_database() <> 'planificator_staging' THEN
    RAISE EXCEPTION 'Mauvaise base (%) : ce script ne vise que planificator_staging.', current_database();
  END IF;
  IF EXISTS (SELECT 1 FROM _prisma_migrations WHERE migration_name = '20270104090000_dossier_document_expiry' AND finished_at IS NOT NULL AND rolled_back_at IS NULL) THEN
    RAISE EXCEPTION 'Migration 20270104090000_dossier_document_expiry déjà appliquée : rien à faire.';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM _prisma_migrations WHERE migration_name = '20270103090000_equipment_deposit_tracking' AND finished_at IS NOT NULL AND rolled_back_at IS NULL) THEN
    RAISE EXCEPTION 'Migration préalable 20270103090000_equipment_deposit_tracking absente.';
  END IF;
END $guard$;

ALTER TABLE "hr_documents" ADD COLUMN "expiresAt" DATE;

INSERT INTO _prisma_migrations (id, checksum, finished_at, migration_name, logs, rolled_back_at, started_at, applied_steps_count)
VALUES (gen_random_uuid()::text, 'dfe3184b13e16cc4c82e5472c4de0941177ed4e87c1f0cd2747b98d04ac8d7d2', now(), '20270104090000_dossier_document_expiry', NULL, NULL, now(), 1);
COMMIT;
