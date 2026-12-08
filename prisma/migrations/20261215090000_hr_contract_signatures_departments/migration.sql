-- 08/12/2026 — Heures RH, lot 10 : signature du contrat ou d'un avenant par le salarié, services de l'entreprise.
-- Migration ADDITIVE : deux types et trois tables neufs. Aucune table existante modifiée, aucune donnée lue ni réécrite.
CREATE TYPE "ContractSignatureKind" AS ENUM ('CONTRACT', 'AMENDMENT');

CREATE TYPE "ContractSignatureStatus" AS ENUM ('PENDING', 'SIGNED', 'DECLINED', 'WITHDRAWN');

CREATE TABLE "employee_contract_signatures" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "contractId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "kind" "ContractSignatureKind" NOT NULL,
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL DEFAULT '',
    "terms" TEXT NOT NULL,
    "contentHash" TEXT NOT NULL,
    "status" "ContractSignatureStatus" NOT NULL DEFAULT 'PENDING',
    "requestedById" TEXT NOT NULL,
    "requestedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "respondedAt" TIMESTAMP(3),
    "signerUserId" TEXT,
    "signerName" TEXT,
    "declineReason" TEXT,

    CONSTRAINT "employee_contract_signatures_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "employee_contract_signatures_contractId_status_idx" ON "employee_contract_signatures"("contractId", "status");

CREATE INDEX "employee_contract_signatures_employeeId_companyId_status_idx" ON "employee_contract_signatures"("employeeId", "companyId", "status");

-- Une seule demande en attente par contrat : deux demandes simultanées ne passent pas toutes les deux.
CREATE UNIQUE INDEX "employee_contract_signatures_one_pending" ON "employee_contract_signatures"("contractId") WHERE "status" = 'PENDING';

-- Une signature porte toujours sa date, son compte et le nom retapé ; une demande en attente n'en porte aucun.
ALTER TABLE "employee_contract_signatures" ADD CONSTRAINT "employee_contract_signatures_signed_complete"
  CHECK (("status" = 'SIGNED') = ("signerUserId" IS NOT NULL AND "signerName" IS NOT NULL) AND ("status" = 'PENDING') = ("respondedAt" IS NULL));

ALTER TABLE "employee_contract_signatures" ADD CONSTRAINT "employee_contract_signatures_contractId_fkey"
  FOREIGN KEY ("contractId") REFERENCES "employee_contracts"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "employee_contract_signatures" ADD CONSTRAINT "employee_contract_signatures_employeeId_companyId_fkey"
  FOREIGN KEY ("employeeId", "companyId") REFERENCES "employees"("id", "companyId")
  ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "hr_departments" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "hr_departments_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "hr_departments_id_companyId_key" ON "hr_departments"("id", "companyId");

CREATE UNIQUE INDEX "hr_departments_companyId_name_key" ON "hr_departments"("companyId", "name");

CREATE TABLE "employee_departments" (
    "employeeId" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "departmentId" TEXT NOT NULL,
    "assignedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "employee_departments_pkey" PRIMARY KEY ("employeeId")
);

CREATE UNIQUE INDEX "employee_departments_employeeId_companyId_key" ON "employee_departments"("employeeId", "companyId");

CREATE INDEX "employee_departments_departmentId_companyId_idx" ON "employee_departments"("departmentId", "companyId");

ALTER TABLE "employee_departments" ADD CONSTRAINT "employee_departments_employeeId_companyId_fkey"
  FOREIGN KEY ("employeeId", "companyId") REFERENCES "employees"("id", "companyId")
  ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "employee_departments" ADD CONSTRAINT "employee_departments_departmentId_companyId_fkey"
  FOREIGN KEY ("departmentId", "companyId") REFERENCES "hr_departments"("id", "companyId")
  ON DELETE RESTRICT ON UPDATE CASCADE;
