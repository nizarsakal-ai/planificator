-- Planificator — application manuelle de la migration 20261226090000_housing_places en production
-- (Neon SQL Editor, projet « planificator », branche « production », base « neondb », rôle neondb_owner).
-- Préproduction : même script en remplaçant 'neondb' par 'planificator_staging' dans la garde ci-dessous.
-- Tout-ou-rien (BEGIN/COMMIT). Refuse de s'exécuter : hors de la base neondb, si la migration est déjà appliquée, ou si les
-- migrations précédentes de main manquent. Corps identique au fichier de migration (sans ses commentaires) ;
-- checksum = SHA-256 du fichier.
-- Effet : table housing_places (carnet des logements), type HousingPlaceKind, colonne facultative accommodations.housingPlaceId.
-- Aucune ligne modifiée. Ensuite : scripts/housing-places-backfill.ts range les séjours existants dans le carnet.
BEGIN;
DO $guard$ BEGIN
  IF current_database() <> 'neondb' THEN
    RAISE EXCEPTION 'Mauvaise base (%) : ce script ne vise que neondb (production).', current_database();
  END IF;
  IF EXISTS (SELECT 1 FROM _prisma_migrations WHERE migration_name = '20261226090000_housing_places' AND finished_at IS NOT NULL AND rolled_back_at IS NULL) THEN
    RAISE EXCEPTION 'Migration 20261226090000_housing_places déjà appliquée : rien à faire.';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM _prisma_migrations WHERE migration_name = '20261225090000_ai_consent_on_behalf' AND finished_at IS NOT NULL AND rolled_back_at IS NULL) THEN
    RAISE EXCEPTION 'Migration préalable 20261225090000_ai_consent_on_behalf absente.';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM _prisma_migrations WHERE migration_name = '20261225090000_hr_signature_attestation' AND finished_at IS NOT NULL AND rolled_back_at IS NULL) THEN
    RAISE EXCEPTION 'Migration préalable 20261225090000_hr_signature_attestation absente.';
  END IF;
END $guard$;
UPDATE _prisma_migrations SET rolled_back_at = now() WHERE migration_name = '20261226090000_housing_places' AND finished_at IS NULL AND rolled_back_at IS NULL;

CREATE TYPE "HousingPlaceKind" AS ENUM ('UNKNOWN', 'HOTEL', 'APARTMENT', 'HOUSE', 'GITE', 'OTHER');

ALTER TABLE "accommodations" ADD COLUMN     "housingPlaceId" TEXT;

CREATE TABLE "housing_places" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "name" TEXT,
    "kind" "HousingPlaceKind" NOT NULL DEFAULT 'UNKNOWN',
    "address" TEXT NOT NULL,
    "city" TEXT,
    "zipCode" TEXT,
    "matchKey" TEXT NOT NULL,
    "latitude" DOUBLE PRECISION,
    "longitude" DOUBLE PRECISION,
    "beds" INTEGER,
    "bedrooms" INTEGER,
    "truckParking" BOOLEAN,
    "kitchen" BOOLEAN,
    "wifi" BOOLEAN,
    "nightlyPriceCents" INTEGER,
    "bookingUrl" TEXT,
    "hostName" TEXT,
    "hostPhone" TEXT,
    "hostEmail" TEXT,
    "supplierId" TEXT,
    "rating" INTEGER,
    "ratingComment" TEXT,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "housing_places_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "housing_places_companyId_idx" ON "housing_places"("companyId");

CREATE INDEX "housing_places_supplierId_idx" ON "housing_places"("supplierId");

CREATE UNIQUE INDEX "housing_places_companyId_matchKey_key" ON "housing_places"("companyId", "matchKey");

CREATE INDEX "accommodations_housingPlaceId_idx" ON "accommodations"("housingPlaceId");

ALTER TABLE "accommodations" ADD CONSTRAINT "accommodations_housingPlaceId_fkey" FOREIGN KEY ("housingPlaceId") REFERENCES "housing_places"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "housing_places" ADD CONSTRAINT "housing_places_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "housing_places" ADD CONSTRAINT "housing_places_supplierId_fkey" FOREIGN KEY ("supplierId") REFERENCES "suppliers"("id") ON DELETE SET NULL ON UPDATE CASCADE;

INSERT INTO _prisma_migrations (id, checksum, finished_at, migration_name, logs, rolled_back_at, started_at, applied_steps_count)
VALUES (gen_random_uuid()::text, '0d6af87f2896366d8278b0a52249ff2109fee4eb3eddeff36d9e09b646f38a10', now(), '20261226090000_housing_places', NULL, NULL, now(), 1);
COMMIT;
