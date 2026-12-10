-- Heures RH, lot 24 — plage des heures de nuit et jours fériés retenus par la convention collective.
-- Additif : trois colonnes facultatives sur "hr_hours_rules" (vides partout au départ : plage légale 21 h – 6 h et les
-- 11 jours fériés légaux). Aucune autre table, colonne ou ligne n'est modifiée.
ALTER TABLE "hr_hours_rules" ADD COLUMN "nightStartMinute" INTEGER;
ALTER TABLE "hr_hours_rules" ADD COLUMN "nightEndMinute" INTEGER;
ALTER TABLE "hr_hours_rules" ADD COLUMN "holidayMask" INTEGER;

-- Plage de nuit : début et fin donnés ensemble ; début entre 20 h et minuit, fin entre 5 h et 7 h (minutes depuis minuit).
-- Les « IS NOT NULL » sont nécessaires : sans eux, un début sans fin donnerait NULL, que PostgreSQL laisse passer.
ALTER TABLE "hr_hours_rules" ADD CONSTRAINT "hr_hours_rules_night_window" CHECK (
  ("nightStartMinute" IS NULL AND "nightEndMinute" IS NULL)
  OR ("nightStartMinute" IS NOT NULL AND "nightEndMinute" IS NOT NULL
      AND "nightStartMinute" IN (1200, 1260, 1320, 1380, 0) AND "nightEndMinute" IN (300, 360, 420))
);
-- Jours fériés retenus : un bit par jour férié légal (11 jours) ; vide pour les 11.
ALTER TABLE "hr_hours_rules" ADD CONSTRAINT "hr_hours_rules_holiday_mask" CHECK ("holidayMask" IS NULL OR "holidayMask" BETWEEN 0 AND 2047);
