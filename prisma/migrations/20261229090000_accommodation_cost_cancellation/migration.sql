-- Logements, lot 3 : coût du séjour et date limite d'annulation gratuite.
-- Additive : deux colonnes facultatives, vides au départ ; aucune ligne existante modifiée.
ALTER TABLE "accommodations" ADD COLUMN "totalPriceCents" INTEGER;
ALTER TABLE "accommodations" ADD COLUMN "freeCancellationUntil" DATE;
