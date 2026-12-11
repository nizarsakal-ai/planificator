-- Heures RH, lot 22 — heures complémentaires majorées à 25 % (au-delà du dixième du contrat) dans l'export de paie.
-- Additif : la liste fermée des éléments d'export de paie est élargie d'une valeur ('COMPLEMENTARY_25'). La nouvelle
-- liste contient toutes les anciennes valeurs. Aucune table, colonne ou ligne n'est créée, modifiée ni supprimée.

ALTER TABLE "payroll_export_codes" DROP CONSTRAINT "payroll_export_codes_element_known";
ALTER TABLE "payroll_export_codes"
  ADD CONSTRAINT "payroll_export_codes_element_known"
  CHECK ("element" IN ('NORMAL_HOURS', 'COMPLEMENTARY_HOURS', 'COMPLEMENTARY_25', 'OVERTIME_25', 'OVERTIME_50', 'NIGHT_HOURS', 'HOLIDAY_HOURS', 'ABS_VACATION', 'ABS_SICK', 'ABS_UNPAID', 'ABS_TRAINING', 'ABS_OTHER', 'BONUS', 'EXPENSE', 'ADVANCE'));
