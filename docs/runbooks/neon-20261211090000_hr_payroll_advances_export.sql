-- Planificator — application manuelle de la migration 20261211090000_hr_payroll_advances_export en production
-- (Neon SQL Editor, projet « planificator », branche « production », base « neondb », rôle neondb_owner).
-- Tout-ou-rien (BEGIN/COMMIT). Refuse de s'exécuter : hors de la base neondb, si la migration est déjà appliquée, ou si la
-- migration précédente de main manque. Corps identique au fichier de migration ; checksum = SHA-256 du fichier.
BEGIN;
DO $$ BEGIN
  IF current_database() <> 'neondb' THEN
    RAISE EXCEPTION 'Mauvaise base (%) : ce script ne vise que neondb (production).', current_database();
  END IF;
  IF EXISTS (SELECT 1 FROM _prisma_migrations WHERE migration_name = '20261211090000_hr_payroll_advances_export' AND finished_at IS NOT NULL AND rolled_back_at IS NULL) THEN
    RAISE EXCEPTION 'Migration 20261211090000_hr_payroll_advances_export déjà appliquée : rien à faire.';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM _prisma_migrations WHERE migration_name = '20261210090000_hr_attendance_punches_kiosks' AND finished_at IS NOT NULL AND rolled_back_at IS NULL) THEN
    RAISE EXCEPTION 'Migration préalable 20261210090000_hr_attendance_punches_kiosks absente.';
  END IF;
END $$;
UPDATE _prisma_migrations SET rolled_back_at = now() WHERE migration_name = '20261211090000_hr_payroll_advances_export' AND finished_at IS NULL AND rolled_back_at IS NULL;

-- 08/12/2026 — Heures RH, lot 4 : acomptes sur salaire, matricules de paie et codes de l'export pour le logiciel de paie.
-- Migration ADDITIVE : un type et trois tables neufs, aucune table existante modifiée, aucune donnée lue ni écrite.
-- Sans ces tables, les écrans du lot (drapeau HR_PAYROLL_ENABLED, désactivé par défaut) restent simplement fermés.
CREATE TYPE "SalaryAdvanceStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED');

CREATE TABLE "salary_advances" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "year" INTEGER NOT NULL,
    "month" INTEGER NOT NULL,
    "amountCents" BIGINT NOT NULL,
    "note" TEXT,
    "status" "SalaryAdvanceStatus" NOT NULL DEFAULT 'PENDING',
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "decidedById" TEXT,
    "decidedAt" TIMESTAMP(3),

    CONSTRAINT "salary_advances_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "salary_advances_period_bound" CHECK ("year" BETWEEN 2000 AND 2100 AND "month" BETWEEN 1 AND 12),
    CONSTRAINT "salary_advances_amount_bound" CHECK ("amountCents" > 0 AND "amountCents" <= 1000000000),
    CONSTRAINT "salary_advances_note_bound" CHECK ("note" IS NULL OR char_length("note") BETWEEN 1 AND 200),
    CONSTRAINT "salary_advances_decision_traced" CHECK (("status" = 'PENDING' AND "decidedById" IS NULL AND "decidedAt" IS NULL) OR ("status" <> 'PENDING' AND "decidedById" IS NOT NULL AND "decidedAt" IS NOT NULL))
);

CREATE TABLE "payroll_export_codes" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "element" TEXT NOT NULL,
    "exportCode" TEXT NOT NULL,
    "updatedById" TEXT NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "payroll_export_codes_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "payroll_export_codes_element_known" CHECK ("element" IN ('NORMAL_HOURS', 'OVERTIME_25', 'OVERTIME_50', 'NIGHT_HOURS', 'ABS_VACATION', 'ABS_SICK', 'ABS_UNPAID', 'ABS_TRAINING', 'ABS_OTHER', 'BONUS', 'EXPENSE', 'ADVANCE')),
    CONSTRAINT "payroll_export_codes_shape" CHECK ("exportCode" ~ '^[A-Za-z0-9_.-]{1,20}$')
);

CREATE TABLE "employee_payroll_numbers" (
    "employeeId" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "payrollNumber" TEXT NOT NULL,
    "updatedById" TEXT NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "employee_payroll_numbers_pkey" PRIMARY KEY ("employeeId"),
    CONSTRAINT "employee_payroll_numbers_shape" CHECK ("payrollNumber" ~ '^[A-Za-z0-9_.-]{1,20}$')
);

CREATE INDEX "salary_advances_companyId_year_month_idx" ON "salary_advances"("companyId", "year", "month");

CREATE INDEX "salary_advances_employeeId_companyId_idx" ON "salary_advances"("employeeId", "companyId");

CREATE UNIQUE INDEX "payroll_export_codes_companyId_element_key" ON "payroll_export_codes"("companyId", "element");

CREATE UNIQUE INDEX "employee_payroll_numbers_companyId_payrollNumber_key" ON "employee_payroll_numbers"("companyId", "payrollNumber");

ALTER TABLE "salary_advances"
  ADD CONSTRAINT "salary_advances_employeeId_companyId_fkey"
  FOREIGN KEY ("employeeId", "companyId") REFERENCES "employees"("id", "companyId")
  ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "payroll_export_codes"
  ADD CONSTRAINT "payroll_export_codes_companyId_fkey"
  FOREIGN KEY ("companyId") REFERENCES "companies"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "employee_payroll_numbers"
  ADD CONSTRAINT "employee_payroll_numbers_employeeId_companyId_fkey"
  FOREIGN KEY ("employeeId", "companyId") REFERENCES "employees"("id", "companyId")
  ON DELETE RESTRICT ON UPDATE CASCADE;

INSERT INTO _prisma_migrations (id, checksum, finished_at, migration_name, logs, rolled_back_at, started_at, applied_steps_count)
VALUES (gen_random_uuid()::text, '7f02a22f5e7fa15f9e87b148978b60278291e0b161df2bf142a2296aab050796', now(), '20261211090000_hr_payroll_advances_export', NULL, NULL, now(), 1);
COMMIT;
