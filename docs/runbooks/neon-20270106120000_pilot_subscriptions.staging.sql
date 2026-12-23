-- Planificator — application manuelle de la migration 20270106120000_pilot_subscriptions (base « planificator_staging », rôle neondb_owner).
-- Tout-ou-rien. Refuse de s'exécuter hors de la base planificator_staging, si la migration est déjà appliquée, ou si 20270104090000_dossier_document_expiry manque.
-- Indépendante de 20270105120000_pilot_review_checks (lot S2) : l'ordre d'application entre les deux est libre.
-- Effet : deux tables neuves et vides "pilot_subscriptions" et "pilot_subscription_invoices" (abonnements Pilote). Aucune ligne modifiée.
-- checksum = SHA-256 du fichier de migration.
BEGIN;
DO $guard$ BEGIN
  IF current_database() <> 'planificator_staging' THEN
    RAISE EXCEPTION 'Mauvaise base (%) : ce script ne vise que planificator_staging.', current_database();
  END IF;
  IF EXISTS (SELECT 1 FROM _prisma_migrations WHERE migration_name = '20270106120000_pilot_subscriptions' AND finished_at IS NOT NULL AND rolled_back_at IS NULL) THEN
    RAISE EXCEPTION 'Migration 20270106120000_pilot_subscriptions déjà appliquée : rien à faire.';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM _prisma_migrations WHERE migration_name = '20270104090000_dossier_document_expiry' AND finished_at IS NOT NULL AND rolled_back_at IS NULL) THEN
    RAISE EXCEPTION 'Migration préalable 20270104090000_dossier_document_expiry absente.';
  END IF;
END $guard$;
CREATE TABLE "pilot_subscriptions" (
    "id" TEXT NOT NULL,
    "billingCompanyId" TEXT NOT NULL,
    "clientCompanyId" TEXT NOT NULL,
    "worksiteId" TEXT NOT NULL,
    "offer" TEXT NOT NULL,
    "startMonth" TEXT NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "updatedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "pilot_subscriptions_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "pilot_subscription_invoices" (
    "id" TEXT NOT NULL,
    "subscriptionId" TEXT NOT NULL,
    "month" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "invoiceId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "pilot_subscription_invoices_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "pilot_subscriptions_clientCompanyId_idx" ON "pilot_subscriptions"("clientCompanyId");

CREATE INDEX "pilot_subscriptions_worksiteId_billingCompanyId_idx" ON "pilot_subscriptions"("worksiteId", "billingCompanyId");

CREATE UNIQUE INDEX "pilot_subscriptions_billingCompanyId_clientCompanyId_key" ON "pilot_subscriptions"("billingCompanyId", "clientCompanyId");

CREATE UNIQUE INDEX "pilot_subscription_invoices_invoiceId_key" ON "pilot_subscription_invoices"("invoiceId");

CREATE UNIQUE INDEX "pilot_subscription_invoices_subscriptionId_month_key" ON "pilot_subscription_invoices"("subscriptionId", "month");

CREATE UNIQUE INDEX "pilot_subscription_invoices_invoiceId_companyId_key" ON "pilot_subscription_invoices"("invoiceId", "companyId");

ALTER TABLE "pilot_subscriptions" ADD CONSTRAINT "pilot_subscriptions_billingCompanyId_fkey" FOREIGN KEY ("billingCompanyId") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "pilot_subscriptions" ADD CONSTRAINT "pilot_subscriptions_clientCompanyId_fkey" FOREIGN KEY ("clientCompanyId") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "pilot_subscriptions" ADD CONSTRAINT "pilot_subscriptions_worksiteId_billingCompanyId_fkey" FOREIGN KEY ("worksiteId", "billingCompanyId") REFERENCES "worksites"("id", "companyId") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "pilot_subscription_invoices" ADD CONSTRAINT "pilot_subscription_invoices_subscriptionId_fkey" FOREIGN KEY ("subscriptionId") REFERENCES "pilot_subscriptions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "pilot_subscription_invoices" ADD CONSTRAINT "pilot_subscription_invoices_invoiceId_companyId_fkey" FOREIGN KEY ("invoiceId", "companyId") REFERENCES "invoices"("id", "companyId") ON DELETE RESTRICT ON UPDATE CASCADE;

INSERT INTO _prisma_migrations (id, checksum, finished_at, migration_name, logs, rolled_back_at, started_at, applied_steps_count)
VALUES (gen_random_uuid()::text, 'a5d3c2193c3d59fca057d461850bdcb9e03d3eeab9181bad52bda0d0c6779764', now(), '20270106120000_pilot_subscriptions', NULL, NULL, now(), 1);
COMMIT;
