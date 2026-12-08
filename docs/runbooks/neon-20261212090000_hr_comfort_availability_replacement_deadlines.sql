-- Planificator — application manuelle de la migration 20261212090000_hr_comfort_availability_replacement_deadlines en production
-- (Neon SQL Editor, projet « planificator », branche « production », base « neondb », rôle neondb_owner).
-- Tout-ou-rien (BEGIN/COMMIT). Refuse de s'exécuter : hors de la base neondb, si la migration est déjà appliquée, ou si la
-- migration précédente de main manque. Corps identique au fichier de migration ; checksum = SHA-256 du fichier.
BEGIN;
DO $$ BEGIN
  IF current_database() <> 'neondb' THEN
    RAISE EXCEPTION 'Mauvaise base (%) : ce script ne vise que neondb (production).', current_database();
  END IF;
  IF EXISTS (SELECT 1 FROM _prisma_migrations WHERE migration_name = '20261212090000_hr_comfort_availability_replacement_deadlines' AND finished_at IS NOT NULL AND rolled_back_at IS NULL) THEN
    RAISE EXCEPTION 'Migration 20261212090000_hr_comfort_availability_replacement_deadlines déjà appliquée : rien à faire.';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM _prisma_migrations WHERE migration_name = '20261211090000_hr_payroll_advances_export' AND finished_at IS NOT NULL AND rolled_back_at IS NULL) THEN
    RAISE EXCEPTION 'Migration préalable 20261211090000_hr_payroll_advances_export absente.';
  END IF;
END $$;
UPDATE _prisma_migrations SET rolled_back_at = now() WHERE migration_name = '20261212090000_hr_comfort_availability_replacement_deadlines' AND finished_at IS NULL AND rolled_back_at IS NULL;

-- 08/12/2026 — Heures RH, lot 5 : disponibilités déclarées, créneau à remplacer, échéances des salariés et leurs rappels.
-- Migration ADDITIVE : deux valeurs de plus dans "NotificationType" (non utilisées ici, aucune ligne touchée), une colonne
-- "toReplace" sur "work_shifts" (faux par défaut, aucune ligne réécrite), trois tables neuves. Aucune donnée lue ni écrite.
-- Sans elles, les écrans du lot (drapeau HR_COMFORT_ENABLED, désactivé par défaut) restent simplement fermés.
ALTER TYPE "NotificationType" ADD VALUE IF NOT EXISTS 'EMPLOYEE_DEADLINE_EXPIRING';

ALTER TYPE "NotificationType" ADD VALUE IF NOT EXISTS 'EMPLOYEE_DEADLINE_EXPIRED';

ALTER TABLE "work_shifts" ADD COLUMN "toReplace" BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE "employee_availabilities" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "weekday" INTEGER NOT NULL,
    "startMinute" INTEGER NOT NULL,
    "endMinute" INTEGER NOT NULL,
    "updatedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "employee_availabilities_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "employee_availabilities_weekday_bound" CHECK ("weekday" BETWEEN 1 AND 7),
    CONSTRAINT "employee_availabilities_range_bound" CHECK ("startMinute" >= 0 AND "startMinute" < "endMinute" AND "endMinute" <= 1440)
);

CREATE TABLE "employee_deadlines" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "dueDate" DATE NOT NULL,
    "note" TEXT,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "employee_deadlines_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "employee_deadlines_label_bound" CHECK (char_length("label") BETWEEN 1 AND 120),
    CONSTRAINT "employee_deadlines_note_bound" CHECK ("note" IS NULL OR char_length("note") BETWEEN 1 AND 300),
    CONSTRAINT "employee_deadlines_date_bound" CHECK ("dueDate" BETWEEN DATE '2000-01-01' AND DATE '2100-12-31')
);

CREATE TABLE "employee_deadline_reminders" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "deadlineId" TEXT NOT NULL,
    "dueDate" DATE NOT NULL,
    "thresholdDays" INTEGER NOT NULL,
    "recipientUserId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "employee_deadline_reminders_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "employee_deadline_reminders_threshold_known" CHECK ("thresholdDays" IN (30, 7, 0))
);

CREATE INDEX "employee_availabilities_employeeId_companyId_weekday_idx" ON "employee_availabilities"("employeeId", "companyId", "weekday");

CREATE INDEX "employee_availabilities_companyId_idx" ON "employee_availabilities"("companyId");

CREATE INDEX "employee_deadlines_companyId_dueDate_idx" ON "employee_deadlines"("companyId", "dueDate");

CREATE INDEX "employee_deadlines_employeeId_companyId_idx" ON "employee_deadlines"("employeeId", "companyId");

CREATE UNIQUE INDEX "employee_deadlines_id_companyId_key" ON "employee_deadlines"("id", "companyId");

CREATE INDEX "employee_deadline_reminders_companyId_idx" ON "employee_deadline_reminders"("companyId");

CREATE UNIQUE INDEX "employee_deadline_reminders_deadlineId_dueDate_thresholdDay_key" ON "employee_deadline_reminders"("deadlineId", "dueDate", "thresholdDays", "recipientUserId");

ALTER TABLE "employee_availabilities" ADD CONSTRAINT "employee_availabilities_employeeId_companyId_fkey"
  FOREIGN KEY ("employeeId", "companyId") REFERENCES "employees"("id", "companyId")
  ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "employee_deadlines" ADD CONSTRAINT "employee_deadlines_employeeId_companyId_fkey"
  FOREIGN KEY ("employeeId", "companyId") REFERENCES "employees"("id", "companyId")
  ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "employee_deadline_reminders" ADD CONSTRAINT "employee_deadline_reminders_deadlineId_companyId_fkey"
  FOREIGN KEY ("deadlineId", "companyId") REFERENCES "employee_deadlines"("id", "companyId")
  ON DELETE RESTRICT ON UPDATE CASCADE;

INSERT INTO _prisma_migrations (id, checksum, finished_at, migration_name, logs, rolled_back_at, started_at, applied_steps_count)
VALUES (gen_random_uuid()::text, '26a15601178aae7b42e0212e60996f85dfe63cf1d8bb9373534156a36ffc873b', now(), '20261212090000_hr_comfort_availability_replacement_deadlines', NULL, NULL, now(), 1);
COMMIT;
