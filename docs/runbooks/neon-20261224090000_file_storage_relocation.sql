-- Planificator — application manuelle de la migration 20261224090000_file_storage_relocation en production
-- (Neon SQL Editor, projet « planificator », branche « production », base « neondb », rôle neondb_owner).
-- Préproduction : même script en remplaçant 'neondb' par 'planificator_staging' dans la garde ci-dessous.
-- Tout-ou-rien (BEGIN/COMMIT). Refuse de s'exécuter : hors de la base neondb, si la migration est déjà appliquée, ou si la
-- migration précédente de main manque. Corps identique au fichier de migration (sans ses commentaires) ;
-- checksum = SHA-256 du fichier.
-- Effet : les déclencheurs d'immuabilité des pièces véhicule et des sources d'import acceptent UNE relocalisation du
-- fichier de Cloudinary vers OVH (même clé, même empreinte). Aucune ligne modifiée, aucune table touchée.
BEGIN;
DO $guard$ BEGIN
  IF current_database() <> 'neondb' THEN
    RAISE EXCEPTION 'Mauvaise base (%) : ce script ne vise que neondb (production).', current_database();
  END IF;
  IF EXISTS (SELECT 1 FROM _prisma_migrations WHERE migration_name = '20261224090000_file_storage_relocation' AND finished_at IS NOT NULL AND rolled_back_at IS NULL) THEN
    RAISE EXCEPTION 'Migration 20261224090000_file_storage_relocation déjà appliquée : rien à faire.';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM _prisma_migrations WHERE migration_name = '20261223090000_vehicle_documents_ovh_storage' AND finished_at IS NOT NULL AND rolled_back_at IS NULL) THEN
    RAISE EXCEPTION 'Migration préalable 20261223090000_vehicle_documents_ovh_storage absente.';
  END IF;
END $guard$;
UPDATE _prisma_migrations SET rolled_back_at = now() WHERE migration_name = '20261224090000_file_storage_relocation' AND finished_at IS NULL AND rolled_back_at IS NULL;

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

INSERT INTO _prisma_migrations (id, checksum, finished_at, migration_name, logs, rolled_back_at, started_at, applied_steps_count)
VALUES (gen_random_uuid()::text, '292ab54e5b84db6a9b8d223b9a3361c518f66e2bdbb64f7346f966da2b2cd5c2', now(), '20261224090000_file_storage_relocation', NULL, NULL, now(), 1);
COMMIT;
