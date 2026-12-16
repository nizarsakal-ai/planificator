-- Cautions du matériel : suivi sur la réservation (reçue, rendue, montant retenu et motif).
-- Additif : cinq colonnes facultatives sur "equipment_bookings" (vides partout : caution « à recevoir » si un montant est noté)
-- et une contrainte de cohérence. Aucune autre table, colonne ou ligne n'est modifiée.
ALTER TABLE "equipment_bookings"
  ADD COLUMN "depositReceivedOn" DATE,
  ADD COLUMN "depositMethod" TEXT,
  ADD COLUMN "depositSettledOn" DATE,
  ADD COLUMN "depositRetainedCents" INTEGER,
  ADD COLUMN "depositRetainedReason" TEXT;

-- Jamais reçue ⇒ tout est vide ; reçue ⇒ montant et mode ; soldée ⇒ retenue entre 0 et le montant, motivée si elle n'est pas nulle.
ALTER TABLE "equipment_bookings" ADD CONSTRAINT "equipment_bookings_deposit_check" CHECK (
  ("depositReceivedOn" IS NULL AND "depositMethod" IS NULL AND "depositSettledOn" IS NULL
    AND "depositRetainedCents" IS NULL AND "depositRetainedReason" IS NULL)
  OR ("depositReceivedOn" IS NOT NULL AND "depositCents" IS NOT NULL AND "depositCents" > 0
    AND "depositMethod" IS NOT NULL AND "depositMethod" IN ('CHECK', 'CARD', 'TRANSFER', 'CASH')
    AND (
      ("depositSettledOn" IS NULL AND "depositRetainedCents" IS NULL AND "depositRetainedReason" IS NULL)
      OR ("depositSettledOn" IS NOT NULL AND "depositSettledOn" >= "depositReceivedOn" AND "depositRetainedCents" IS NOT NULL
        AND (("depositRetainedCents" = 0 AND "depositRetainedReason" IS NULL)
          OR ("depositRetainedCents" > 0 AND "depositRetainedCents" <= "depositCents"
            AND "depositRetainedReason" IS NOT NULL AND length(btrim("depositRetainedReason")) BETWEEN 1 AND 500)))
    ))
);
