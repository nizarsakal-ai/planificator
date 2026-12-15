-- 08/12/2026 — Heures RH, lot 8 : demi-journées d'absence, report des congés non pris, proposition d'un remplacement au salarié.
-- Migration ADDITIVE : deux colonnes sur "absences" (fausses par défaut : toute absence existante reste en journées
-- entières), une colonne sur "leave_policies" (vide par défaut : aucun report, comme aujourd'hui), un type et une table
-- neufs. Aucune donnée lue ni réécrite.
ALTER TABLE "absences" ADD COLUMN "startsAfternoon" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "absences" ADD COLUMN "endsAtNoon" BOOLEAN NOT NULL DEFAULT false;

-- Une absence d'un seul jour ne peut pas être à la fois « après-midi seulement » et « matin seulement ».
ALTER TABLE "absences" ADD CONSTRAINT "absences_half_day_single" CHECK (NOT ("startsAfternoon" AND "endsAtNoon" AND "startDate" = "endDate"));

ALTER TABLE "leave_policies" ADD COLUMN "carryOverCapX100" INTEGER;

ALTER TABLE "leave_policies" ADD CONSTRAINT "leave_policies_carry_over_bound" CHECK ("carryOverCapX100" IS NULL OR "carryOverCapX100" BETWEEN 0 AND 36600);

CREATE TYPE "ShiftOfferStatus" AS ENUM ('PENDING', 'ACCEPTED', 'DECLINED', 'CANCELLED');

CREATE TABLE "shift_offers" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "shiftId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "status" "ShiftOfferStatus" NOT NULL DEFAULT 'PENDING',
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "respondedAt" TIMESTAMP(3),

    CONSTRAINT "shift_offers_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "shift_offers_shiftId_status_idx" ON "shift_offers"("shiftId", "status");

CREATE INDEX "shift_offers_employeeId_companyId_status_idx" ON "shift_offers"("employeeId", "companyId", "status");

ALTER TABLE "shift_offers" ADD CONSTRAINT "shift_offers_shiftId_fkey"
  FOREIGN KEY ("shiftId") REFERENCES "work_shifts"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "shift_offers" ADD CONSTRAINT "shift_offers_employeeId_companyId_fkey"
  FOREIGN KEY ("employeeId", "companyId") REFERENCES "employees"("id", "companyId")
  ON DELETE RESTRICT ON UPDATE CASCADE;
