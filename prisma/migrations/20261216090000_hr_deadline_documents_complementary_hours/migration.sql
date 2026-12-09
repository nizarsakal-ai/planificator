-- Heures RH, lot 11 — échéance reliée à une pièce du coffre des documents RH, heures complémentaires des temps partiels.
-- Additif : une colonne facultative (NULL partout au départ), une clé étrangère, un index, et la liste fermée des
-- éléments d'export de paie élargie d'une valeur. Aucune ligne existante n'est modifiée ni supprimée.

-- 1. Échéance → pièce du coffre. La clé composée (documentId, companyId) interdit de relier une pièce d'une autre société.
ALTER TABLE "employee_deadlines" ADD COLUMN "documentId" TEXT;

ALTER TABLE "employee_deadlines"
  ADD CONSTRAINT "employee_deadlines_documentId_companyId_fkey"
  FOREIGN KEY ("documentId", "companyId") REFERENCES "hr_documents"("id", "companyId") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE INDEX "employee_deadlines_documentId_companyId_idx" ON "employee_deadlines"("documentId", "companyId");

-- 2. Élément d'export « heures complémentaires » : la nouvelle liste contient toutes les anciennes valeurs.
ALTER TABLE "payroll_export_codes" DROP CONSTRAINT "payroll_export_codes_element_known";
ALTER TABLE "payroll_export_codes"
  ADD CONSTRAINT "payroll_export_codes_element_known"
  CHECK ("element" IN ('NORMAL_HOURS', 'COMPLEMENTARY_HOURS', 'OVERTIME_25', 'OVERTIME_50', 'NIGHT_HOURS', 'ABS_VACATION', 'ABS_SICK', 'ABS_UNPAID', 'ABS_TRAINING', 'ABS_OTHER', 'BONUS', 'EXPENSE', 'ADVANCE'));
