-- Heures RH, lot 53 — contingent annuel d'heures supplémentaires fixé par la convention collective.
-- Additif : une colonne facultative sur "hr_hours_rules" (vide partout au départ : 220 h légales).
-- Aucune autre table, colonne ou ligne n'est modifiée.
ALTER TABLE "hr_hours_rules" ADD COLUMN "annualOvertimeQuotaHours" INTEGER;

-- Contingent : un nombre entier d'heures de 50 à 600, ou vide.
ALTER TABLE "hr_hours_rules" ADD CONSTRAINT "hr_hours_rules_annual_quota" CHECK ("annualOvertimeQuotaHours" IS NULL OR "annualOvertimeQuotaHours" BETWEEN 50 AND 600);
