-- Carnet des logements : un lieu réutilisable par adresse, auquel chaque séjour (accommodations) est rattaché.
-- Additive : une table neuve, un type énuméré et une colonne facultative sur accommodations. Aucune ligne modifiée ;
-- le rangement des séjours existants se fait ensuite par le script scripts/housing-places-backfill.ts.
-- CreateEnum
CREATE TYPE "HousingPlaceKind" AS ENUM ('UNKNOWN', 'HOTEL', 'APARTMENT', 'HOUSE', 'GITE', 'OTHER');

-- AlterTable
ALTER TABLE "accommodations" ADD COLUMN     "housingPlaceId" TEXT;

-- CreateTable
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

-- CreateIndex
CREATE INDEX "housing_places_companyId_idx" ON "housing_places"("companyId");

-- CreateIndex
CREATE INDEX "housing_places_supplierId_idx" ON "housing_places"("supplierId");

-- CreateIndex
CREATE UNIQUE INDEX "housing_places_companyId_matchKey_key" ON "housing_places"("companyId", "matchKey");

-- CreateIndex
CREATE INDEX "accommodations_housingPlaceId_idx" ON "accommodations"("housingPlaceId");

-- AddForeignKey
ALTER TABLE "accommodations" ADD CONSTRAINT "accommodations_housingPlaceId_fkey" FOREIGN KEY ("housingPlaceId") REFERENCES "housing_places"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "housing_places" ADD CONSTRAINT "housing_places_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "housing_places" ADD CONSTRAINT "housing_places_supplierId_fkey" FOREIGN KEY ("supplierId") REFERENCES "suppliers"("id") ON DELETE SET NULL ON UPDATE CASCADE;

