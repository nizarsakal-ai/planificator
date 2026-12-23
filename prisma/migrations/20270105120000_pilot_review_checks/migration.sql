-- Planificator Pilote, lot S2 : trace des contrôles humains de la file opérateur (« vérifié » par qui, quand).
-- Additif : une table neuve, vide. Aucune autre table, colonne ou ligne n'est modifiée.
CREATE TABLE "pilot_review_checks" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "targetId" TEXT NOT NULL,
    "version" TEXT NOT NULL,
    "checkedById" TEXT NOT NULL,
    "checkedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "pilot_review_checks_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "pilot_review_checks_checkedAt_idx" ON "pilot_review_checks"("checkedAt");

CREATE UNIQUE INDEX "pilot_review_checks_companyId_kind_targetId_version_key" ON "pilot_review_checks"("companyId", "kind", "targetId", "version");

ALTER TABLE "pilot_review_checks" ADD CONSTRAINT "pilot_review_checks_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
