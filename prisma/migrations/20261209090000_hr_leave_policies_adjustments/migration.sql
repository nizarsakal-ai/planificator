-- 08/12/2026 — Heures RH, lot 2 : règles de congés et ajustements de solde. Migration ADDITIVE : deux valeurs de plus
-- dans "AbsenceType" (aucune ligne existante touchée), deux types et deux tables neufs, aucune donnée lue ni écrite.
-- Les nouvelles valeurs ne sont pas utilisées dans cette migration. Sans ces tables, les écrans de congés (drapeau
-- HR_LEAVE_ENABLED, désactivé par défaut) restent simplement fermés.
ALTER TYPE "AbsenceType" ADD VALUE IF NOT EXISTS 'RTT';

ALTER TYPE "AbsenceType" ADD VALUE IF NOT EXISTS 'COMP_REST';

CREATE TYPE "LeaveKind" AS ENUM ('VACATION', 'RTT', 'COMP_REST');

CREATE TYPE "LeaveCountingMethod" AS ENUM ('WORKING_DAYS_6', 'WORKING_DAYS_5');

CREATE TABLE "leave_policies" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "kind" "LeaveKind" NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "countingMethod" "LeaveCountingMethod" NOT NULL,
    "accrualPerMonthX100" INTEGER NOT NULL DEFAULT 0,
    "annualAllowanceX100" INTEGER NOT NULL DEFAULT 0,
    "annualCapX100" INTEGER,
    "periodStartMonth" INTEGER NOT NULL,
    "allowAnticipated" BOOLEAN NOT NULL DEFAULT false,
    "updatedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "leave_policies_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "leave_policies_accrual_bound" CHECK ("accrualPerMonthX100" BETWEEN 0 AND 1000),
    CONSTRAINT "leave_policies_allowance_bound" CHECK ("annualAllowanceX100" BETWEEN 0 AND 36600),
    CONSTRAINT "leave_policies_cap_bound" CHECK ("annualCapX100" IS NULL OR "annualCapX100" BETWEEN 0 AND 36600),
    CONSTRAINT "leave_policies_month_bound" CHECK ("periodStartMonth" BETWEEN 1 AND 12)
);

CREATE TABLE "leave_adjustments" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "kind" "LeaveKind" NOT NULL,
    "daysX100" INTEGER NOT NULL,
    "effectiveDate" DATE NOT NULL,
    "reason" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "leave_adjustments_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "leave_adjustments_days_bound" CHECK ("daysX100" <> 0 AND "daysX100" BETWEEN -36600 AND 36600),
    CONSTRAINT "leave_adjustments_reason_bound" CHECK (char_length("reason") BETWEEN 1 AND 300)
);

CREATE UNIQUE INDEX "leave_policies_companyId_kind_key" ON "leave_policies"("companyId", "kind");

CREATE INDEX "leave_adjustments_employeeId_companyId_kind_effectiveDate_idx" ON "leave_adjustments"("employeeId", "companyId", "kind", "effectiveDate");

CREATE INDEX "leave_adjustments_companyId_createdAt_idx" ON "leave_adjustments"("companyId", "createdAt");

ALTER TABLE "leave_policies"
  ADD CONSTRAINT "leave_policies_companyId_fkey"
  FOREIGN KEY ("companyId") REFERENCES "companies"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "leave_adjustments"
  ADD CONSTRAINT "leave_adjustments_employeeId_companyId_fkey"
  FOREIGN KEY ("employeeId", "companyId") REFERENCES "employees"("id", "companyId")
  ON DELETE RESTRICT ON UPDATE CASCADE;
