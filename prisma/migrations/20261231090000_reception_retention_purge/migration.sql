-- RGPD (13/12/2026) : suppression des procès-verbaux de réception et des réserves 10 ans après la réception des travaux
-- (registre A8). Drapeau RECEPTION_PV_PURGE_ENABLED éteint par défaut. Aucune table ni colonne, aucune ligne modifiée :
-- une fonction ajoutée, deux fonctions de déclencheur remplacées. À appliquer avec le rôle propriétaire, AVANT la fusion.
--
-- Les règles d'immuabilité du lot D restent entières (aucune modification, aucun vidage, aucune suppression), sauf une
-- seule exception : la SUPPRESSION ligne à ligne, dans une transaction qui annonce la purge
-- (`set_config('planificator.retention_purge', 'on', true)`), d'un élément d'un chantier dont la base vérifie elle-même,
-- avec sa propre horloge, que la réception la plus récente date de plus de 10 ans et qu'aucune réserve n'y a été créée,
-- levée ou annulée depuis moins de 10 ans.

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

-- Réserve : règles du lot D inchangées ; la suppression reste interdite hors purge de rétention vérifiée par la base.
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
