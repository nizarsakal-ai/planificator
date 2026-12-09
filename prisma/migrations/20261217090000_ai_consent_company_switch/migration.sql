-- Accord de l'utilisateur avant l'IA (Apple 5.1.2) et interrupteur IA par société (accord de sous-traitance).
-- Additive : deux colonnes facultatives sur users, une colonne avec valeur par défaut sur company_settings.
ALTER TABLE "users" ADD COLUMN "aiConsentAt" TIMESTAMP(3);
ALTER TABLE "users" ADD COLUMN "aiConsentVersion" TEXT;
ALTER TABLE "company_settings" ADD COLUMN "aiEnabled" BOOLEAN NOT NULL DEFAULT true;
