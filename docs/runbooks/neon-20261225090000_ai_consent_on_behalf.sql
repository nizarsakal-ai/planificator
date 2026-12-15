-- Planificator — application manuelle de la migration 20261225090000_ai_consent_on_behalf en production
-- (Neon SQL Editor, projet « planificator », branche « production », base « neondb », rôle neondb_owner).
-- Préproduction : même script en remplaçant 'neondb' par 'planificator_staging' dans la garde ci-dessous.
-- Tout-ou-rien (BEGIN/COMMIT). Refuse de s'exécuter : hors de la base neondb, si la migration est déjà appliquée, ou si la
-- migration précédente de main manque. Corps identique au fichier de migration (sans ses commentaires) ;
-- checksum = SHA-256 du fichier.
-- Effet : quatre colonnes facultatives, sans valeur par défaut (accord collectif IA de la société, retrait individuel).
-- Aucune ligne modifiée ; l'accord reste absent tant qu'un administrateur ne le donne pas.
BEGIN;
DO $guard$ BEGIN
  IF current_database() <> 'neondb' THEN
    RAISE EXCEPTION 'Mauvaise base (%) : ce script ne vise que neondb (production).', current_database();
  END IF;
  IF EXISTS (SELECT 1 FROM _prisma_migrations WHERE migration_name = '20261225090000_ai_consent_on_behalf' AND finished_at IS NOT NULL AND rolled_back_at IS NULL) THEN
    RAISE EXCEPTION 'Migration 20261225090000_ai_consent_on_behalf déjà appliquée : rien à faire.';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM _prisma_migrations WHERE migration_name = '20261224090000_file_storage_relocation' AND finished_at IS NOT NULL AND rolled_back_at IS NULL) THEN
    RAISE EXCEPTION 'Migration préalable 20261224090000_file_storage_relocation absente.';
  END IF;
END $guard$;
UPDATE _prisma_migrations SET rolled_back_at = now() WHERE migration_name = '20261225090000_ai_consent_on_behalf' AND finished_at IS NULL AND rolled_back_at IS NULL;

ALTER TABLE "company_settings" ADD COLUMN "aiConsentOnBehalfAt" TIMESTAMP(3);
ALTER TABLE "company_settings" ADD COLUMN "aiConsentOnBehalfBy" TEXT;
ALTER TABLE "company_settings" ADD COLUMN "aiConsentOnBehalfVersion" TEXT;
ALTER TABLE "users" ADD COLUMN "aiOptOutAt" TIMESTAMP(3);

INSERT INTO _prisma_migrations (id, checksum, finished_at, migration_name, logs, rolled_back_at, started_at, applied_steps_count)
VALUES (gen_random_uuid()::text, 'fb6fd1bc88205dfb03ad6deb3eef45a004d9fe02078e8e8c41672043efa5d18f', now(), '20261225090000_ai_consent_on_behalf', NULL, NULL, now(), 1);
COMMIT;
