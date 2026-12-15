-- Heures RH, lot 27 (10/12/2026) : le salarié peut signer une attestation ou un document (remise de matériel,
-- règlement intérieur, consignes de sécurité, charte informatique, texte libre), en plus de son contrat et des avenants.
-- Additive : une valeur ajoutée à l'énumération des natures de signature ; aucune ligne existante modifiée.
ALTER TYPE "ContractSignatureKind" ADD VALUE IF NOT EXISTS 'ATTESTATION';

-- Une demande en attente au plus par contrat POUR LE CONTRAT OU UN AVENANT, et une au plus pour une attestation.
-- (La nouvelle valeur n'est pas citée ici : PostgreSQL refuse de l'utiliser dans la transaction qui la crée.)
DROP INDEX "employee_contract_signatures_one_pending";
CREATE UNIQUE INDEX "employee_contract_signatures_one_pending" ON "employee_contract_signatures"("contractId") WHERE "status" = 'PENDING' AND "kind" IN ('CONTRACT', 'AMENDMENT');
CREATE UNIQUE INDEX "employee_contract_signatures_one_pending_attestation" ON "employee_contract_signatures"("contractId") WHERE "status" = 'PENDING' AND "kind" NOT IN ('CONTRACT', 'AMENDMENT');
