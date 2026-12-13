-- Planificator — application manuelle de la migration 20261203090000_employee_module_grants en production
-- (Neon SQL Editor, projet « planificator », branche « production », base « neondb », rôle neondb_owner).
-- Tout-ou-rien (BEGIN/COMMIT). Refuse de s'exécuter : hors de la base neondb, si la migration est déjà appliquée, ou si la
-- migration précédente de main manque. Corps identique au fichier de migration ; checksum = SHA-256 du fichier.
BEGIN;
DO $$ BEGIN
  IF current_database() <> 'neondb' THEN
    RAISE EXCEPTION 'Mauvaise base (%) : ce script ne vise que neondb (production).', current_database();
  END IF;
  IF EXISTS (SELECT 1 FROM _prisma_migrations WHERE migration_name = '20261203090000_employee_module_grants' AND finished_at IS NOT NULL AND rolled_back_at IS NULL) THEN
    RAISE EXCEPTION 'Migration 20261203090000_employee_module_grants déjà appliquée : rien à faire.';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM _prisma_migrations WHERE migration_name = '20261129090000_v2_acquisition_attachment_upload_source' AND finished_at IS NOT NULL AND rolled_back_at IS NULL) THEN
    RAISE EXCEPTION 'Migration préalable 20261129090000_v2_acquisition_attachment_upload_source absente.';
  END IF;
END $$;
UPDATE _prisma_migrations SET rolled_back_at = now() WHERE migration_name = '20261203090000_employee_module_grants' AND finished_at IS NULL AND rolled_back_at IS NULL;

-- 03/12/2026 — Accès délégués par module (demande de Nizar) : le SUPER_ADMIN coche, par fiche employé, les modules du
-- tableau de bord auxquels la personne a accès. Migration ADDITIVE : une table neuve, aucune table existante modifiée,
-- aucune donnée lue ni écrite. Sans cette table, l'application refuse simplement tout accès délégué (repli fermé).
CREATE TABLE "employee_module_grants" (
    "employeeId" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "moduleKey" TEXT NOT NULL,
    "grantedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "employee_module_grants_pkey" PRIMARY KEY ("employeeId", "moduleKey"),
    CONSTRAINT "employee_module_grants_moduleKey_bound" CHECK (char_length("moduleKey") BETWEEN 1 AND 64)
);

CREATE INDEX "employee_module_grants_companyId_idx" ON "employee_module_grants"("companyId");

ALTER TABLE "employee_module_grants"
  ADD CONSTRAINT "employee_module_grants_employeeId_companyId_fkey"
  FOREIGN KEY ("employeeId", "companyId") REFERENCES "employees"("id", "companyId")
  ON DELETE CASCADE ON UPDATE CASCADE;

INSERT INTO _prisma_migrations (id, checksum, finished_at, migration_name, logs, rolled_back_at, started_at, applied_steps_count)
VALUES (gen_random_uuid()::text, '5f9cf59a014289ea84ddd9b866f680993828088d7cce54c92d1026ea90d2fff6', now(), '20261203090000_employee_module_grants', NULL, NULL, now(), 1);
COMMIT;
