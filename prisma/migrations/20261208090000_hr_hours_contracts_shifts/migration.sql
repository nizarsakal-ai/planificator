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
