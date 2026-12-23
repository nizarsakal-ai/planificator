-- Planificator — application manuelle de la migration 20270105120000_pilot_review_checks (base « planificator_staging », rôle neondb_owner).
-- Tout-ou-rien. Refuse de s'exécuter hors de la base planificator_staging, si la migration est déjà appliquée, ou si 20270104090000_dossier_document_expiry manque.
-- Effet : une table neuve et vide "pilot_review_checks" (contrôles « vérifié » de la file opérateur). Aucune ligne modifiée.
-- checksum = SHA-256 du fichier de migration.
BEGIN;
DO $guard$ BEGIN
  IF current_database() <> 'planificator_staging' THEN
    RAISE EXCEPTION 'Mauvaise base (%) : ce script ne vise que planificator_staging.', current_database();
  END IF;
  IF EXISTS (SELECT 1 FROM _prisma_migrations WHERE migration_name = '20270105120000_pilot_review_checks' AND finished_at IS NOT NULL AND rolled_back_at IS NULL) THEN
    RAISE EXCEPTION 'Migration 20270105120000_pilot_review_checks déjà appliquée : rien à faire.';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM _prisma_migrations WHERE migration_name = '20270104090000_dossier_document_expiry' AND finished_at IS NOT NULL AND rolled_back_at IS NULL) THEN
    RAISE EXCEPTION 'Migration préalable 20270104090000_dossier_document_expiry absente.';
  END IF;
END $guard$;

CREATE TABLE "pilot_review_checks" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "targetId" TEXT NOT NULL,
    "version" TEXT NOT NULL,
    "checkedById" TEXT NOT NULL,
    "checkedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "pilot_review_checks_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "pilot_review_checks_checkedAt_idx" ON "pilot_review_checks"("checkedAt");

CREATE UNIQUE INDEX "pilot_review_checks_companyId_kind_targetId_version_key" ON "pilot_review_checks"("companyId", "kind", "targetId", "version");

ALTER TABLE "pilot_review_checks" ADD CONSTRAINT "pilot_review_checks_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

INSERT INTO _prisma_migrations (id, checksum, finished_at, migration_name, logs, rolled_back_at, started_at, applied_steps_count)
VALUES (gen_random_uuid()::text, 'c8d491e1ab11e157d3622008341267024f5300c7eab6e118e3bbbd76df26516f', now(), '20270105120000_pilot_review_checks', NULL, NULL, now(), 1);
COMMIT;
