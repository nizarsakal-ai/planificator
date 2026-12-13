-- Copie des fichiers Cloudinary vers OVH (cron /api/cron/file-storage-backfill) : autoriser UN seul changement
-- d'emplacement sur deux tables protégées par des déclencheurs d'immuabilité. Aucune ligne n'est modifiée ici.
--
-- 1. "vehicle_document_versions" : storageProvider peut passer de 'cloudinary' à 'ovh-s3' (jamais l'inverse), toutes
--    les autres colonnes inchangées — la clé (storageKey), l'empreinte (sha256) et la taille restent identiques, le
--    fichier est copié à l'identique sous la même clé. Le reste du déclencheur est repris mot pour mot de
--    20261025120000_vehicles_v3_documents (suppression interdite, validation humaine puis remplacement seuls).
-- 2. "vehicle_address_imports" : storageId peut passer de « <clé> » à « ovh-s3:<clé> » (même clé, préfixe OVH), sans
--    changer d'état ni aucune autre colonne. Le reste du déclencheur est repris mot pour mot de
--    20261024190200_vehicle_import_state_machine.
-- Rejouable (CREATE OR REPLACE) ; refuse de s'exécuter si les déclencheurs d'origine sont absents.

DO $$
BEGIN
  IF to_regclass('"vehicle_document_versions"') IS NULL OR to_regclass('"vehicle_address_imports"') IS NULL THEN
    RAISE EXCEPTION 'STOCKAGE_OVH: tables "vehicle_document_versions" / "vehicle_address_imports" absentes';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE NOT tgisinternal AND tgname = 'vehicle_document_versions_v3_guard')
     OR NOT EXISTS (SELECT 1 FROM pg_trigger WHERE NOT tgisinternal AND tgname = 'vehicle_import_immutable_source') THEN
    RAISE EXCEPTION 'STOCKAGE_OVH: déclencheurs d''immuabilité attendus absents';
  END IF;
END $$;

CREATE OR REPLACE FUNCTION "vehicle_documents_v3_guard_version"() RETURNS trigger
LANGUAGE plpgsql AS $fn$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'VEHICLES_V3: une version de document ne se supprime pas.'
      USING ERRCODE = '23514', CONSTRAINT = 'vehicle_document_versions_v3_immutable_check';
  END IF;
  IF TG_OP = 'INSERT' THEN
    NEW."uploadedAt" := clock_timestamp();
    IF NEW."supersededAt" IS NOT NULL THEN
      RAISE EXCEPTION 'VEHICLES_V3: une version est créée courante.'
        USING ERRCODE = '23514', CONSTRAINT = 'vehicle_document_versions_v3_initial_check';
    END IF;
    RETURN NEW;
  END IF;
  -- Seule exception ajoutée : relocalisation du fichier de 'cloudinary' vers 'ovh-s3' (même clé, même empreinte).
  IF ROW(NEW."id", NEW."companyId", NEW."truckId", NEW."documentId", NEW."versionNumber",
         CASE WHEN OLD."storageProvider" = 'cloudinary' AND NEW."storageProvider" = 'ovh-s3'
              THEN OLD."storageProvider" ELSE NEW."storageProvider" END,
         NEW."storageKey", NEW."storageResourceType", NEW."storageDeliveryType",
         NEW."originalFilename", NEW."mimeType", NEW."sizeBytes", NEW."sha256",
         NEW."issuedOn", NEW."validFrom", NEW."validUntil", NEW."issuerName", NEW."referenceNumber", NEW."observations",
         NEW."mileage", NEW."maintenanceEntryId", NEW."uploadedById", NEW."uploadedByNameSnapshot", NEW."uploadedAt",
         NEW."idempotencyKey", NEW."requestHash")
     IS DISTINCT FROM
     ROW(OLD."id", OLD."companyId", OLD."truckId", OLD."documentId", OLD."versionNumber",
         OLD."storageProvider", OLD."storageKey", OLD."storageResourceType", OLD."storageDeliveryType",
         OLD."originalFilename", OLD."mimeType", OLD."sizeBytes", OLD."sha256",
         OLD."issuedOn", OLD."validFrom", OLD."validUntil", OLD."issuerName", OLD."referenceNumber", OLD."observations",
         OLD."mileage", OLD."maintenanceEntryId", OLD."uploadedById", OLD."uploadedByNameSnapshot", OLD."uploadedAt",
         OLD."idempotencyKey", OLD."requestHash")
     OR (OLD."verifiedAt" IS NOT NULL AND ROW(NEW."verifiedAt", NEW."verifiedById", NEW."verifiedByNameSnapshot")
         IS DISTINCT FROM ROW(OLD."verifiedAt", OLD."verifiedById", OLD."verifiedByNameSnapshot"))
     OR (OLD."supersededAt" IS NOT NULL AND NEW."supersededAt" IS DISTINCT FROM OLD."supersededAt")
     OR (OLD."supersededAt" IS NULL AND NEW."supersededAt" IS NOT NULL AND NEW."verifiedAt" IS DISTINCT FROM OLD."verifiedAt") THEN
    RAISE EXCEPTION 'VEHICLES_V3: version immuable ; seules la validation humaine puis le remplacement sont autorisés.'
      USING ERRCODE = '23514', CONSTRAINT = 'vehicle_document_versions_v3_immutable_check';
  END IF;
  RETURN NEW;
END;
$fn$;

CREATE OR REPLACE FUNCTION vehicle_import_immutable_source() RETURNS TRIGGER LANGUAGE plpgsql AS $$
DECLARE
 relocated "vehicle_address_imports"%ROWTYPE;
BEGIN
 IF (NEW."id",NEW."companyId",NEW."truckId",NEW."createdById",NEW."createdAt",NEW."sourceHash",NEW."mime",NEW."filename") IS DISTINCT FROM (OLD."id",OLD."companyId",OLD."truckId",OLD."createdById",OLD."createdAt",OLD."sourceHash",OLD."mime",OLD."filename") THEN
  RAISE EXCEPTION 'import identity immutable' USING ERRCODE='23514';
 END IF;
 IF NEW."status" = OLD."status" THEN
  IF NEW IS DISTINCT FROM OLD THEN
   -- Seule exception ajoutée : relocalisation de la source vers OVH (storageId « <clé> » → « ovh-s3:<clé> »), rien d'autre.
   relocated := OLD;
   relocated."storageId" := NEW."storageId";
   IF left(OLD."storageId", 7) = 'ovh-s3:' OR NEW."storageId" IS DISTINCT FROM ('ovh-s3:' || OLD."storageId")
      OR NEW IS DISTINCT FROM relocated THEN
    RAISE EXCEPTION 'same-state import mutation forbidden' USING ERRCODE='23514';
   END IF;
  END IF;
  RETURN NEW;
 END IF;
 IF NOT ((OLD."status"='PROCESSING' AND NEW."status" IN ('DRAFT','FAILED')) OR (OLD."status"='DRAFT' AND NEW."status"='APPROVED') OR (OLD."status"='APPROVED' AND NEW."status"='CONSUMED')) THEN
  RAISE EXCEPTION 'import transition forbidden' USING ERRCODE='23514';
 END IF;
 IF OLD."status" <> 'PROCESSING' AND NEW."storageId" IS DISTINCT FROM OLD."storageId" THEN
  RAISE EXCEPTION 'import source immutable' USING ERRCODE='23514';
 END IF;
 IF OLD."status"='PROCESSING' AND (NEW."revision" <> 0 OR NEW."reviewedById" IS NOT NULL OR NEW."reviewedAt" IS NOT NULL OR NEW."consumptionKey" IS NOT NULL) THEN
  RAISE EXCEPTION 'import processing cannot approve' USING ERRCODE='23514';
 END IF;
 IF OLD."status"='DRAFT' AND (NEW."revision" <> OLD."revision"+1 OR NEW."reviewedById" IS NULL OR NEW."reviewedAt" IS NULL OR NEW."consumptionKey" IS NOT NULL) THEN
  RAISE EXCEPTION 'explicit revision review required' USING ERRCODE='23514';
 END IF;
 IF OLD."status"='APPROVED' AND ((NEW."candidates",NEW."warnings",NEW."revision",NEW."reviewedAt",NEW."reviewedById") IS DISTINCT FROM (OLD."candidates",OLD."warnings",OLD."revision",OLD."reviewedAt",OLD."reviewedById") OR NEW."consumptionKey" IS NULL) THEN
  RAISE EXCEPTION 'approved import immutable' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $$;
