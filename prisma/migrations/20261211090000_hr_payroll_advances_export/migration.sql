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
