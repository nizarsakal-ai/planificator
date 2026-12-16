-- Chantiers — statut « Annulé ».
-- Additif : une valeur ajoutée au type "WorksiteStatus". Aucune table, colonne ou ligne n'est modifiée.
ALTER TYPE "WorksiteStatus" ADD VALUE IF NOT EXISTS 'CANCELLED';
