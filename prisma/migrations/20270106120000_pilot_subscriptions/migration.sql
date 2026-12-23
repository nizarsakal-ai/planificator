-- CreateTable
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

-- CreateTable
CREATE TABLE "pilot_subscription_invoices" (
    "id" TEXT NOT NULL,
    "subscriptionId" TEXT NOT NULL,
    "month" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "invoiceId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "pilot_subscription_invoices_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "pilot_subscriptions_clientCompanyId_idx" ON "pilot_subscriptions"("clientCompanyId");

-- CreateIndex
CREATE INDEX "pilot_subscriptions_worksiteId_billingCompanyId_idx" ON "pilot_subscriptions"("worksiteId", "billingCompanyId");

-- CreateIndex
CREATE UNIQUE INDEX "pilot_subscriptions_billingCompanyId_clientCompanyId_key" ON "pilot_subscriptions"("billingCompanyId", "clientCompanyId");

-- CreateIndex
CREATE UNIQUE INDEX "pilot_subscription_invoices_invoiceId_key" ON "pilot_subscription_invoices"("invoiceId");

-- CreateIndex
CREATE UNIQUE INDEX "pilot_subscription_invoices_subscriptionId_month_key" ON "pilot_subscription_invoices"("subscriptionId", "month");

-- CreateIndex
CREATE UNIQUE INDEX "pilot_subscription_invoices_invoiceId_companyId_key" ON "pilot_subscription_invoices"("invoiceId", "companyId");

-- AddForeignKey
ALTER TABLE "pilot_subscriptions" ADD CONSTRAINT "pilot_subscriptions_billingCompanyId_fkey" FOREIGN KEY ("billingCompanyId") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pilot_subscriptions" ADD CONSTRAINT "pilot_subscriptions_clientCompanyId_fkey" FOREIGN KEY ("clientCompanyId") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pilot_subscriptions" ADD CONSTRAINT "pilot_subscriptions_worksiteId_billingCompanyId_fkey" FOREIGN KEY ("worksiteId", "billingCompanyId") REFERENCES "worksites"("id", "companyId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pilot_subscription_invoices" ADD CONSTRAINT "pilot_subscription_invoices_subscriptionId_fkey" FOREIGN KEY ("subscriptionId") REFERENCES "pilot_subscriptions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pilot_subscription_invoices" ADD CONSTRAINT "pilot_subscription_invoices_invoiceId_companyId_fkey" FOREIGN KEY ("invoiceId", "companyId") REFERENCES "invoices"("id", "companyId") ON DELETE RESTRICT ON UPDATE CASCADE;

