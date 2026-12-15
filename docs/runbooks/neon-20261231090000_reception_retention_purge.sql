-- Planificator — application manuelle de la migration 20261231090000_reception_retention_purge (base « neondb », rôle neondb_owner).
-- Préproduction : même script en remplaçant 'neondb' par 'planificator_staging' dans la garde ci-dessous.
-- Tout-ou-rien. Refuse de s'exécuter hors de la base neondb, si la migration est déjà appliquée, ou si 20261230090000_contract_signature_otp manque.
-- Effet : fonction reception_retention_expired ajoutée ; fonctions de déclencheur reception_history_immutable et
-- worksite_reserve_guard remplacées : les procès-verbaux de réception et les réserves restent non modifiables et non
-- supprimables, sauf suppression par la purge RGPD (transaction qui annonce planificator.retention_purge = on) d'un
-- chantier dont la dernière réception date de plus de 10 ans, vérifié par la base. Aucune table, colonne ni ligne
-- modifiée. Corps identique au fichier de migration (sans ses commentaires) ; checksum = SHA-256 du fichier.
BEGIN;
DO $guard$ BEGIN
  IF current_database() <> 'neondb' THEN
    RAISE EXCEPTION 'Mauvaise base (%) : ce script ne vise que neondb.', current_database();
  END IF;
  IF EXISTS (SELECT 1 FROM _prisma_migrations WHERE migration_name = '20261231090000_reception_retention_purge' AND finished_at IS NOT NULL AND rolled_back_at IS NULL) THEN
    RAISE EXCEPTION 'Migration 20261231090000_reception_retention_purge déjà appliquée : rien à faire.';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM _prisma_migrations WHERE migration_name = '20261230090000_contract_signature_otp' AND finished_at IS NOT NULL AND rolled_back_at IS NULL) THEN
    RAISE EXCEPTION 'Migration préalable 20261230090000_contract_signature_otp absente.';
  END IF;
END $guard$;

CREATE FUNCTION reception_retention_expired(p_company TEXT, p_worksite TEXT) RETURNS BOOLEAN LANGUAGE sql STABLE AS $$
  SELECT COALESCE((
    SELECT max(p."receptionDate") FROM "reception_reports" p WHERE p."companyId" = p_company AND p."worksiteId" = p_worksite
  ) < ((now() AT TIME ZONE 'UTC') - interval '10 years')::date, false)
  AND NOT EXISTS (
    SELECT 1 FROM "worksite_reserves" w
    WHERE w."companyId" = p_company AND w."worksiteId" = p_worksite
      AND GREATEST(w."createdAt", w."liftedAt", w."cancelledAt") >= (now() AT TIME ZONE 'UTC') - interval '10 years'
  )
$$;

CREATE OR REPLACE FUNCTION reception_history_immutable() RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' AND TG_LEVEL = 'ROW' AND current_setting('planificator.retention_purge', true) = 'on' THEN
    IF TG_TABLE_NAME = 'reception_reports' THEN
      IF reception_retention_expired(OLD."companyId", OLD."worksiteId") THEN RETURN OLD; END IF;
    ELSIF TG_TABLE_NAME = 'reception_report_reserves' THEN
      IF EXISTS (SELECT 1 FROM "reception_reports" p WHERE p."id" = OLD."reportId" AND p."companyId" = OLD."companyId"
                 AND reception_retention_expired(p."companyId", p."worksiteId")) THEN RETURN OLD; END IF;
    ELSIF TG_TABLE_NAME = 'worksite_reserve_files' THEN
      IF EXISTS (SELECT 1 FROM "worksite_reserves" w WHERE w."id" = OLD."reserveId" AND w."companyId" = OLD."companyId"
                 AND reception_retention_expired(w."companyId", w."worksiteId")) THEN RETURN OLD; END IF;
    END IF;
  END IF;
  RAISE EXCEPTION 'reception history immutable' USING ERRCODE = '23514';
END $$;

CREATE OR REPLACE FUNCTION worksite_reserve_guard() RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF current_setting('planificator.retention_purge', true) = 'on'
       AND NOT EXISTS (SELECT 1 FROM "reception_report_reserves" r WHERE r."reserveId" = OLD."id" AND r."companyId" = OLD."companyId")
       AND reception_retention_expired(OLD."companyId", OLD."worksiteId") THEN
      RETURN OLD;
    END IF;
    RAISE EXCEPTION 'worksite reserve cannot be deleted' USING ERRCODE = '23514';
  END IF;
  IF (NEW."id", NEW."companyId", NEW."worksiteId", NEW."number", NEW."createdById", NEW."createdAt")
     IS DISTINCT FROM (OLD."id", OLD."companyId", OLD."worksiteId", OLD."number", OLD."createdById", OLD."createdAt") THEN
    RAISE EXCEPTION 'worksite reserve identity immutable' USING ERRCODE = '23514';
  END IF;
  IF OLD."status" <> 'OPEN' THEN
    RAISE EXCEPTION 'closed worksite reserve immutable' USING ERRCODE = '23514';
  END IF;
  IF NEW."status" = 'CANCELLED' AND EXISTS (
    SELECT 1 FROM "reception_report_reserves" r WHERE r."reserveId" = OLD."id" AND r."companyId" = OLD."companyId"
  ) THEN
    RAISE EXCEPTION 'reserve listed in a reception report cannot be cancelled' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;

INSERT INTO _prisma_migrations (id, checksum, finished_at, migration_name, logs, rolled_back_at, started_at, applied_steps_count)
VALUES (gen_random_uuid()::text, 'c63285debb1523d797f3fd51cc5603f225aba3bff2b1f75975433d45c735f09c', now(), '20261231090000_reception_retention_purge', NULL, NULL, now(), 1);
COMMIT;
