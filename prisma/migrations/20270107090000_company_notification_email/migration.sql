-- Adresse choisie par la société pour ses e-mails d'administration (facultative : vide = adresses des comptes administrateurs).
ALTER TABLE "company_settings" ADD COLUMN "notificationEmail" TEXT;
