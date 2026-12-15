-- Planificator — application manuelle de la migration 20261227090000_housing_place_beds (base « planificator_staging », rôle neondb_owner).
-- Tout-ou-rien. Refuse de s'exécuter hors de la base planificator_staging, si la migration est déjà appliquée, ou si 20261226090000_housing_places manque.
-- Effet : deux colonnes facultatives housing_places.singleBeds et housing_places.doubleBeds. Aucune ligne modifiée.
BEGIN;
DO $guard$ BEGIN
  IF current_database() <> 'planificator_staging' THEN
    RAISE EXCEPTION 'Mauvaise base (%) : ce script ne vise que planificator_staging.', current_database();
  END IF;
  IF EXISTS (SELECT 1 FROM _prisma_migrations WHERE migration_name = '20261227090000_housing_place_beds' AND finished_at IS NOT NULL AND rolled_back_at IS NULL) THEN
    RAISE EXCEPTION 'Migration 20261227090000_housing_place_beds déjà appliquée : rien à faire.';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM _prisma_migrations WHERE migration_name = '20261226090000_housing_places' AND finished_at IS NOT NULL AND rolled_back_at IS NULL) THEN
    RAISE EXCEPTION 'Migration préalable 20261226090000_housing_places absente.';
  END IF;
END $guard$;

ALTER TABLE "housing_places" ADD COLUMN     "singleBeds" INTEGER,
ADD COLUMN     "doubleBeds" INTEGER;

INSERT INTO _prisma_migrations (id, checksum, finished_at, migration_name, logs, rolled_back_at, started_at, applied_steps_count)
VALUES (gen_random_uuid()::text, '01a1e1d567897c73befd2910e202ddced20f7f8c674f87c8c4799d2d9c8cdf8c', now(), '20261227090000_housing_place_beds', NULL, NULL, now(), 1);
COMMIT;
