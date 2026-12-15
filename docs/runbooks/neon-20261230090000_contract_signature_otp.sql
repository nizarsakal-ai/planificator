-- Planificator — application manuelle de la migration 20261230090000_contract_signature_otp (base « neondb », rôle neondb_owner).
-- Préproduction : même script en remplaçant 'neondb' par 'planificator_staging' dans la garde ci-dessous.
-- Tout-ou-rien. Refuse de s'exécuter hors de la base neondb, si la migration est déjà appliquée, ou si 20261229090000_accommodation_cost_cancellation manque.
-- Effet : type ContractSignMethod, sept colonnes facultatives sur employee_contract_signatures (méthode de signature,
-- adresse du code, vérification du code, contreseing de l'employeur, date de remise) et table contract_signature_otps
-- (empreintes des codes à usage unique). Aucune ligne modifiée. Corps identique au fichier de migration (sans ses
-- commentaires) ; checksum = SHA-256 du fichier.
BEGIN;
DO $guard$ BEGIN
  IF current_database() <> 'neondb' THEN
    RAISE EXCEPTION 'Mauvaise base (%) : ce script ne vise que neondb.', current_database();
  END IF;
  IF EXISTS (SELECT 1 FROM _prisma_migrations WHERE migration_name = '20261230090000_contract_signature_otp' AND finished_at IS NOT NULL AND rolled_back_at IS NULL) THEN
    RAISE EXCEPTION 'Migration 20261230090000_contract_signature_otp déjà appliquée : rien à faire.';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM _prisma_migrations WHERE migration_name = '20261229090000_accommodation_cost_cancellation' AND finished_at IS NOT NULL AND rolled_back_at IS NULL) THEN
    RAISE EXCEPTION 'Migration préalable 20261229090000_accommodation_cost_cancellation absente.';
  END IF;
END $guard$;

CREATE TYPE "ContractSignMethod" AS ENUM ('NAME_ONLY', 'EMAIL_OTP');
ALTER TABLE "employee_contract_signatures" ADD COLUMN "signMethod" "ContractSignMethod";
ALTER TABLE "employee_contract_signatures" ADD COLUMN "signerEmail" TEXT;
ALTER TABLE "employee_contract_signatures" ADD COLUMN "otpVerifiedAt" TIMESTAMP(3);
ALTER TABLE "employee_contract_signatures" ADD COLUMN "employerSignerId" TEXT;
ALTER TABLE "employee_contract_signatures" ADD COLUMN "employerSignerName" TEXT;
ALTER TABLE "employee_contract_signatures" ADD COLUMN "employerSignedAt" TIMESTAMP(3);
ALTER TABLE "employee_contract_signatures" ADD COLUMN "deliveredAt" TIMESTAMP(3);
CREATE TABLE "contract_signature_otps" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "signatureId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "salt" TEXT NOT NULL,
    "codeHash" TEXT NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "consumedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "contract_signature_otps_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "contract_signature_otps_signatureId_userId_createdAt_idx" ON "contract_signature_otps"("signatureId", "userId", "createdAt");
ALTER TABLE "contract_signature_otps" ADD CONSTRAINT "contract_signature_otps_signatureId_fkey" FOREIGN KEY ("signatureId") REFERENCES "employee_contract_signatures"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

INSERT INTO _prisma_migrations (id, checksum, finished_at, migration_name, logs, rolled_back_at, started_at, applied_steps_count)
VALUES (gen_random_uuid()::text, 'de46abee03efa3373f7c8a56dbdf917fa93c5d2a58189352a82b5624da357691', now(), '20261230090000_contract_signature_otp', NULL, NULL, now(), 1);
COMMIT;
