-- Carnet des logements : nombre de lits séparés (une personne) et de lits doubles. Colonnes facultatives, aucune ligne modifiée.
ALTER TABLE "housing_places" ADD COLUMN     "singleBeds" INTEGER,
ADD COLUMN     "doubleBeds" INTEGER;
