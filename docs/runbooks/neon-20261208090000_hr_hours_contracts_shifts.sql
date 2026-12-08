-- Planificator — application manuelle de la migration 20261208090000_hr_hours_contracts_shifts en production
-- (Neon SQL Editor, projet « planificator », branche « production », base « neondb », rôle neondb_owner).
-- Tout-ou-rien (BEGIN/COMMIT). Refuse de s'exécuter : hors de la base neondb, si la migration est déjà appliquée, ou si la
-- migration précédente de main manque. Corps identique au fichier de migration ; checksum = SHA-256 du fichier.
BEGIN;
DO $$ BEGIN
  IF current_database() <> 'neondb' THEN
    RAISE EXCEPTION 'Mauvaise base (%) : ce script ne vise que neondb (production).', current_database();
  END IF;
  IF EXISTS (SELECT 1 FROM _prisma_migrations WHERE migration_name = '20261208090000_hr_hours_contracts_shifts' AND finished_at IS NOT NULL AND rolled_back_at IS NULL) THEN
    RAISE EXCEPTION 'Migration 20261208090000_hr_hours_contracts_shifts déjà appliquée : rien à faire.';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM _prisma_migrations WHERE migration_name = '20261203090000_employee_module_grants' AND finished_at IS NOT NULL AND rolled_back_at IS NULL) THEN
    RAISE EXCEPTION 'Migration préalable 20261203090000_employee_module_grants absente.';
  END IF;
END $$;
UPDATE _prisma_migrations SET rolled_back_at = now() WHERE migration_name = '20261208090000_hr_hours_contracts_shifts' AND finished_at IS NULL AND rolled_back_at IS NULL;

-- 08/12/2026 — Heures RH, lot 1 : contrat du salarié et planning à l'heure. Migration ADDITIVE : deux types et deux
-- tables neufs, aucune table existante modifiée, aucune donnée lue ni écrite. Sans ces tables, le module (drapeau
-- HR_HOURS_ENABLED, désactivé par défaut) reste simplement fermé.
CREATE TYPE "EmploymentContractType" AS ENUM ('CDI', 'CDD', 'APPRENTICESHIP', 'INTERIM', 'OTHER');

CREATE TYPE "WorkShiftStatus" AS ENUM ('DRAFT', 'PUBLISHED');

CREATE TABLE "employee_contracts" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "type" "EmploymentContractType" NOT NULL,
    "startDate" DATE NOT NULL,
    "endDate" DATE,
    "weeklyMinutes" INTEGER NOT NULL,
    "hourlyRateCents" INTEGER,
    "monthlyBaseCents" INTEGER,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "employee_contracts_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "employee_contracts_dates_order" CHECK ("endDate" IS NULL OR "endDate" >= "startDate"),
    CONSTRAINT "employee_contracts_weekly_bound" CHECK ("weeklyMinutes" BETWEEN 1 AND 3600),
    CONSTRAINT "employee_contracts_hourly_bound" CHECK ("hourlyRateCents" IS NULL OR "hourlyRateCents" BETWEEN 0 AND 100000),
    CONSTRAINT "employee_contracts_monthly_bound" CHECK ("monthlyBaseCents" IS NULL OR "monthlyBaseCents" BETWEEN 0 AND 100000000)
);

CREATE TABLE "work_shifts" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "startAt" TIMESTAMP(3) NOT NULL,
    "endAt" TIMESTAMP(3) NOT NULL,
    "breakMinutes" INTEGER NOT NULL DEFAULT 0,
    "position" TEXT,
    "note" TEXT,
    "status" "WorkShiftStatus" NOT NULL DEFAULT 'DRAFT',
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "work_shifts_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "work_shifts_order" CHECK ("endAt" > "startAt"),
    CONSTRAINT "work_shifts_max_length" CHECK ("endAt" <= "startAt" + INTERVAL '16 hours'),
    CONSTRAINT "work_shifts_break_bound" CHECK ("breakMinutes" BETWEEN 0 AND 480),
    CONSTRAINT "work_shifts_position_bound" CHECK ("position" IS NULL OR char_length("position") BETWEEN 1 AND 80),
    CONSTRAINT "work_shifts_note_bound" CHECK ("note" IS NULL OR char_length("note") BETWEEN 1 AND 300)
);

CREATE INDEX "employee_contracts_employeeId_companyId_startDate_idx" ON "employee_contracts"("employeeId", "companyId", "startDate");

CREATE INDEX "employee_contracts_companyId_idx" ON "employee_contracts"("companyId");

CREATE INDEX "work_shifts_companyId_startAt_idx" ON "work_shifts"("companyId", "startAt");

CREATE INDEX "work_shifts_employeeId_companyId_startAt_idx" ON "work_shifts"("employeeId", "companyId", "startAt");

ALTER TABLE "employee_contracts"
  ADD CONSTRAINT "employee_contracts_employeeId_companyId_fkey"
  FOREIGN KEY ("employeeId", "companyId") REFERENCES "employees"("id", "companyId")
  ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "work_shifts"
  ADD CONSTRAINT "work_shifts_employeeId_companyId_fkey"
  FOREIGN KEY ("employeeId", "companyId") REFERENCES "employees"("id", "companyId")
  ON DELETE RESTRICT ON UPDATE CASCADE;

INSERT INTO _prisma_migrations (id, checksum, finished_at, migration_name, logs, rolled_back_at, started_at, applied_steps_count)
VALUES (gen_random_uuid()::text, 'ca0207f1b4f0da41214fdc1191d217b0cc93e4a5bd38c39d1532e5aa35025901', now(), '20261208090000_hr_hours_contracts_shifts', NULL, NULL, now(), 1);
COMMIT;
