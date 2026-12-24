-- Planificator — application manuelle de la migration 20270107090000_company_notification_email (base « planificator_staging », rôle neondb_owner).
-- Tout-ou-rien. Refuse de s'exécuter hors de la base planificator_staging, si la migration est déjà appliquée, ou si 20270106120000_pilot_subscriptions manque.
-- Effet : une colonne facultative (vide) "notificationEmail" sur "company_settings". Aucune ligne modifiée.
-- checksum = SHA-256 du fichier de migration.
BEGIN;
DO $guard$ BEGIN
  IF current_database() <> 'planificator_staging' THEN
    RAISE EXCEPTION 'Mauvaise base (%) : ce script ne vise que planificator_staging.', current_database();
  END IF;
  IF EXISTS (SELECT 1 FROM _prisma_migrations WHERE migration_name = '20270107090000_company_notification_email' AND finished_at IS NOT NULL AND rolled_back_at IS NULL) THEN
    RAISE EXCEPTION 'Migration 20270107090000_company_notification_email déjà appliquée : rien à faire.';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM _prisma_migrations WHERE migration_name = '20270106120000_pilot_subscriptions' AND finished_at IS NOT NULL AND rolled_back_at IS NULL) THEN
    RAISE EXCEPTION 'Migration préalable 20270106120000_pilot_subscriptions absente.';
  END IF;
END $guard$;

ALTER TABLE "company_settings" ADD COLUMN "notificationEmail" TEXT;

INSERT INTO _prisma_migrations (id, checksum, finished_at, migration_name, logs, rolled_back_at, started_at, applied_steps_count)
VALUES (gen_random_uuid()::text, 'a2625ca16b101c540e78e3e02a897d5509b246db32b13ec797b76cc8e06a7c10', now(), '20270107090000_company_notification_email', NULL, NULL, now(), 1);
COMMIT;
