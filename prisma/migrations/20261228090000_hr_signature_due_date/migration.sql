-- Heures RH, lot 29 (10/12/2026) : date limite facultative pour signer un document (dernier jour inclus).
-- Additive : une colonne facultative, vide partout au départ (aucune date limite) ; aucune ligne existante modifiée.
ALTER TABLE "employee_contract_signatures" ADD COLUMN "dueDate" DATE;
