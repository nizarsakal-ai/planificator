-- Signature du contrat avec code (13/12/2026), drapeau CONTRACT_SIGNATURE_OTP_ENABLED éteint par défaut.
-- Additive : un type, sept colonnes facultatives (vides partout au départ) et une table neuve pour les codes à usage
-- unique (empreinte seulement, jamais le code). Aucune ligne existante modifiée.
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
