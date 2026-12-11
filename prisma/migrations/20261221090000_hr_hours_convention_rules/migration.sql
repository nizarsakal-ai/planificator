-- Heures RH, lot 23 — règles de la convention collective pour le calcul des heures.
-- Additif : une table neuve "hr_hours_rules" (une ligne par société au plus ; vide partout au départ : toutes les
-- sociétés gardent la règle légale). Aucune table, colonne ou ligne existante n'est modifiée.
CREATE TABLE "hr_hours_rules" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "complementaryCap" TEXT NOT NULL DEFAULT 'TENTH',
    "complementaryRatePct" INTEGER,
    "overtimeRatePct" INTEGER,
    "updatedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "hr_hours_rules_pkey" PRIMARY KEY ("id"),
    -- Plafond des heures complémentaires : dixième (règle légale) ou tiers (convention ou accord, Code du travail L3123-20).
    CONSTRAINT "hr_hours_rules_cap_known" CHECK ("complementaryCap" IN ('TENTH', 'THIRD')),
    -- Taux unique de la convention : 10 % au moins (L3123-21, L3121-33), 100 % au plus ; vide pour la règle légale.
    CONSTRAINT "hr_hours_rules_complementary_rate" CHECK ("complementaryRatePct" IS NULL OR "complementaryRatePct" BETWEEN 10 AND 100),
    CONSTRAINT "hr_hours_rules_overtime_rate" CHECK ("overtimeRatePct" IS NULL OR "overtimeRatePct" BETWEEN 10 AND 100)
);

CREATE UNIQUE INDEX "hr_hours_rules_companyId_key" ON "hr_hours_rules"("companyId");

ALTER TABLE "hr_hours_rules" ADD CONSTRAINT "hr_hours_rules_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
