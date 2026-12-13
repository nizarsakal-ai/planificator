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
