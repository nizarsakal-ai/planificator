-- Planificator — application manuelle de la migration 20270101090000_hr_hours_annual_quota (base « planificator_staging », rôle neondb_owner).
-- Tout-ou-rien. Refuse de s'exécuter hors de la base planificator_staging, si la migration est déjà appliquée, ou si
-- 20261231090000_reception_retention_purge manque.
-- Effet (heures RH, lot 53) : une colonne facultative "annualOvertimeQuotaHours" sur "hr_hours_rules" (vide partout : 220 h
-- légales) et une contrainte (vide ou de 50 à 600). Aucune autre table, colonne ni ligne modifiée.
-- Corps identique au fichier de migration (sans ses commentaires) ; checksum = SHA-256 du fichier.
BEGIN;
DO $guard$ BEGIN
  IF current_database() <> 'planificator_staging' THEN
    RAISE EXCEPTION 'Mauvaise base (%) : ce script ne vise que planificator_staging.', current_database();
  END IF;
  IF EXISTS (SELECT 1 FROM _prisma_migrations WHERE migration_name = '20270101090000_hr_hours_annual_quota' AND finished_at IS NOT NULL AND rolled_back_at IS NULL) THEN
    RAISE EXCEPTION 'Migration 20270101090000_hr_hours_annual_quota déjà appliquée : rien à faire.';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM _prisma_migrations WHERE migration_name = '20261231090000_reception_retention_purge' AND finished_at IS NOT NULL AND rolled_back_at IS NULL) THEN
    RAISE EXCEPTION 'Migration préalable 20261231090000_reception_retention_purge absente.';
  END IF;
END $guard$;

ALTER TABLE "hr_hours_rules" ADD COLUMN "annualOvertimeQuotaHours" INTEGER;
ALTER TABLE "hr_hours_rules" ADD CONSTRAINT "hr_hours_rules_annual_quota" CHECK ("annualOvertimeQuotaHours" IS NULL OR "annualOvertimeQuotaHours" BETWEEN 50 AND 600);

INSERT INTO _prisma_migrations (id, checksum, finished_at, migration_name, logs, rolled_back_at, started_at, applied_steps_count)
VALUES (gen_random_uuid()::text, '198d295c73bedd3195f40844545a11cfde160e5029592243f1c7c9c90b2e11b5', now(), '20270101090000_hr_hours_annual_quota', NULL, NULL, now(), 1);
COMMIT;
