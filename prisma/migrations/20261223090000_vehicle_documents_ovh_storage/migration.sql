-- Stockage des fichiers chez OVH (Object Storage compatible S3, conteneur privé).
-- Pièces véhicule : la contrainte "vehicle_document_versions_v3_values_check" n'acceptait que le fournisseur
-- 'cloudinary'. Elle accepte désormais aussi 'ovh-s3' ; tout le reste de la contrainte est repris à l'identique
-- (stockage privé raw/authenticated, empreintes, bornes, cohérence des dates et de la validation).
-- Aucune ligne n'est modifiée : les versions existantes (toutes 'cloudinary') restent valides.
-- Rejouable : si la contrainte accepte déjà 'ovh-s3', rien n'est fait.
BEGIN;
SET LOCAL lock_timeout = '5s';

DO $$
DECLARE
  current_definition text;
BEGIN
  IF to_regclass('"vehicle_document_versions"') IS NULL THEN
    RAISE EXCEPTION 'STOCKAGE_OVH: table "vehicle_document_versions" absente (migration 20261025120000_vehicles_v3_documents requise)';
  END IF;

  SELECT pg_get_constraintdef(c.oid) INTO current_definition
  FROM pg_constraint c
  WHERE c.conrelid = '"vehicle_document_versions"'::regclass
    AND c.conname = 'vehicle_document_versions_v3_values_check';

  IF current_definition IS NOT NULL AND position('ovh-s3' IN current_definition) > 0 THEN
    RAISE NOTICE 'STOCKAGE_OVH: contrainte déjà à jour, rien à faire';
    RETURN;
  END IF;

  IF current_definition IS NOT NULL THEN
    ALTER TABLE "vehicle_document_versions" DROP CONSTRAINT "vehicle_document_versions_v3_values_check";
  END IF;

  ALTER TABLE "vehicle_document_versions"
    ADD CONSTRAINT "vehicle_document_versions_v3_values_check" CHECK (
      "versionNumber" >= 1
      AND "storageProvider" IN ('cloudinary', 'ovh-s3') AND "storageResourceType" = 'raw' AND "storageDeliveryType" = 'authenticated'
      AND btrim("storageKey") <> '' AND char_length("storageKey") <= 512
      AND btrim("originalFilename") <> '' AND char_length("originalFilename") <= 255
      AND btrim("mimeType") <> '' AND "sizeBytes" > 0
      AND "sha256" ~ '^[0-9a-f]{64}$' AND "requestHash" ~ '^[0-9a-f]{64}$'
      AND ("mileage" IS NULL OR "mileage" BETWEEN 0 AND 9999999)
      AND ("observations" IS NULL OR char_length("observations") <= 2000)
      AND ("issuerName" IS NULL OR char_length("issuerName") <= 200)
      AND ("referenceNumber" IS NULL OR char_length("referenceNumber") <= 100)
      AND ("validFrom" IS NULL OR "validUntil" IS NULL OR "validFrom" <= "validUntil")
      AND btrim("uploadedByNameSnapshot") <> ''
      AND (("verifiedAt" IS NULL AND "verifiedById" IS NULL AND "verifiedByNameSnapshot" IS NULL)
        OR ("verifiedAt" IS NOT NULL AND "verifiedById" IS NOT NULL AND "verifiedByNameSnapshot" IS NOT NULL))
    );
END $$;

-- Vérification : contrainte présente, validée et acceptant les deux fournisseurs.
DO $$
DECLARE
  definition text;
  validated boolean;
BEGIN
  SELECT pg_get_constraintdef(c.oid), c.convalidated INTO definition, validated
  FROM pg_constraint c
  WHERE c.conrelid = '"vehicle_document_versions"'::regclass
    AND c.conname = 'vehicle_document_versions_v3_values_check';
  IF definition IS NULL OR NOT validated
     OR position('ovh-s3' IN definition) = 0 OR position('cloudinary' IN definition) = 0
     OR position('authenticated' IN definition) = 0 THEN
    RAISE EXCEPTION 'STOCKAGE_OVH: contrainte "vehicle_document_versions_v3_values_check" inattendue après migration';
  END IF;
END $$;

COMMIT;
