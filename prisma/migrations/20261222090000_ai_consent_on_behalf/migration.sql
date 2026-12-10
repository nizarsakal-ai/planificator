-- Accord collectif pour l'IA, enregistré par un administrateur au nom de la société.
-- Additive : trois colonnes facultatives sur company_settings, sans valeur par défaut (accord absent = comportement actuel).
ALTER TABLE "company_settings" ADD COLUMN "aiConsentOnBehalfAt" TIMESTAMP(3);
ALTER TABLE "company_settings" ADD COLUMN "aiConsentOnBehalfBy" TEXT;
ALTER TABLE "company_settings" ADD COLUMN "aiConsentOnBehalfVersion" TEXT;
