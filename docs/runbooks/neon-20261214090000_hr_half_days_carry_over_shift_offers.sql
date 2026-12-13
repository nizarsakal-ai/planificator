-- Planificator — application manuelle de la migration 20261214090000_hr_half_days_carry_over_shift_offers en production
-- (Neon SQL Editor, projet « planificator », branche « production », base « neondb », rôle neondb_owner).
-- Tout-ou-rien (BEGIN/COMMIT). Refuse de s'exécuter : hors de la base neondb, si la migration est déjà appliquée, ou si la
-- migration précédente de main manque. Corps identique au fichier de migration ; checksum = SHA-256 du fichier.
BEGIN;
DO $$ BEGIN
  IF current_database() <> 'neondb' THEN
    RAISE EXCEPTION 'Mauvaise base (%) : ce script ne vise que neondb (production).', current_database();
  END IF;
  IF EXISTS (SELECT 1 FROM _prisma_migrations WHERE migration_name = '20261214090000_hr_half_days_carry_over_shift_offers' AND finished_at IS NOT NULL AND rolled_back_at IS NULL) THEN
    RAISE EXCEPTION 'Migration 20261214090000_hr_half_days_carry_over_shift_offers déjà appliquée : rien à faire.';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM _prisma_migrations WHERE migration_name = '20261213090000_hr_messaging_device_badges' AND finished_at IS NOT NULL AND rolled_back_at IS NULL) THEN
    RAISE EXCEPTION 'Migration préalable 20261213090000_hr_messaging_device_badges absente.';
  END IF;
END $$;
UPDATE _prisma_migrations SET rolled_back_at = now() WHERE migration_name = '20261214090000_hr_half_days_carry_over_shift_offers' AND finished_at IS NULL AND rolled_back_at IS NULL;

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

INSERT INTO _prisma_migrations (id, checksum, finished_at, migration_name, logs, rolled_back_at, started_at, applied_steps_count)
VALUES (gen_random_uuid()::text, 'b7679563d0dcedf95217bf1b3936e6ef5665909b14e1a8d05f09eedb81313a48', now(), '20261214090000_hr_half_days_carry_over_shift_offers', NULL, NULL, now(), 1);
COMMIT;
