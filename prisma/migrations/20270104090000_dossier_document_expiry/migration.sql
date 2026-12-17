-- Dossier salarié : fin de validité d'une pièce RH (nulle tant qu'elle n'est pas connue). Colonne ajoutée, rien d'autre.
ALTER TABLE "hr_documents" ADD COLUMN "expiresAt" DATE;
