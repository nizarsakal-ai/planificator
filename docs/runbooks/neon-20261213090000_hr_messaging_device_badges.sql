-- Planificator — application manuelle de la migration 20261213090000_hr_messaging_device_badges en production
-- (Neon SQL Editor, projet « planificator », branche « production », base « neondb », rôle neondb_owner).
-- Tout-ou-rien (BEGIN/COMMIT). Refuse de s'exécuter : hors de la base neondb, si la migration est déjà appliquée, ou si la
-- migration précédente de main manque. Corps identique au fichier de migration ; checksum = SHA-256 du fichier.
BEGIN;
DO $$ BEGIN
  IF current_database() <> 'neondb' THEN
    RAISE EXCEPTION 'Mauvaise base (%) : ce script ne vise que neondb (production).', current_database();
  END IF;
  IF EXISTS (SELECT 1 FROM _prisma_migrations WHERE migration_name = '20261213090000_hr_messaging_device_badges' AND finished_at IS NOT NULL AND rolled_back_at IS NULL) THEN
    RAISE EXCEPTION 'Migration 20261213090000_hr_messaging_device_badges déjà appliquée : rien à faire.';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM _prisma_migrations WHERE migration_name = '20261212090000_hr_comfort_availability_replacement_deadlines' AND finished_at IS NOT NULL AND rolled_back_at IS NULL) THEN
    RAISE EXCEPTION 'Migration préalable 20261212090000_hr_comfort_availability_replacement_deadlines absente.';
  END IF;
END $$;
UPDATE _prisma_migrations SET rolled_back_at = now() WHERE migration_name = '20261213090000_hr_messaging_device_badges' AND finished_at IS NULL AND rolled_back_at IS NULL;

-- 08/12/2026 — Heures RH, lot 6 : messagerie interne et relevés de pointeuse.
-- Migration ADDITIVE : une valeur de plus dans "NotificationType" et dans "PunchSource" (non utilisées ici, aucune ligne
-- touchée), une colonne "deviceKey" sur "timeclock_events" (vide par défaut, aucune ligne réécrite), quatre tables neuves.
-- Aucune donnée lue ni écrite. Sans elles, les écrans du lot (drapeaux HR_MESSAGING_ENABLED et HR_BADGE_READER_ENABLED,
-- désactivés par défaut) restent simplement fermés.
ALTER TYPE "NotificationType" ADD VALUE IF NOT EXISTS 'STAFF_MESSAGE';

ALTER TYPE "PunchSource" ADD VALUE IF NOT EXISTS 'DEVICE';

ALTER TABLE "timeclock_events" ADD COLUMN "deviceKey" TEXT;

-- La valeur 'DEVICE' vient d'être ajoutée : elle est comparée en texte, pour ne pas être utilisée dans la même transaction.
ALTER TABLE "timeclock_events" ADD CONSTRAINT "timeclock_events_device_traced"
  CHECK (("source"::text = 'DEVICE') = ("deviceKey" IS NOT NULL) AND ("deviceKey" IS NULL OR ("createdById" IS NOT NULL AND char_length("deviceKey") BETWEEN 3 AND 80)));

CREATE TABLE "staff_conversations" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "title" TEXT,
    "directKey" TEXT,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastMessageAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "staff_conversations_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "staff_conversations_kind" CHECK (("directKey" IS NULL) <> ("title" IS NULL)),
    CONSTRAINT "staff_conversations_title_bound" CHECK ("title" IS NULL OR char_length("title") BETWEEN 1 AND 80),
    CONSTRAINT "staff_conversations_direct_bound" CHECK ("directKey" IS NULL OR char_length("directKey") BETWEEN 3 AND 140)
);

CREATE TABLE "staff_participants" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "conversationId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "lastReadAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "staff_participants_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "staff_messages" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "conversationId" TEXT NOT NULL,
    "authorId" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "staff_messages_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "staff_messages_body_bound" CHECK (char_length("body") BETWEEN 1 AND 2000)
);

CREATE TABLE "employee_device_badges" (
    "employeeId" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "badgeCode" TEXT NOT NULL,
    "updatedById" TEXT NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "employee_device_badges_pkey" PRIMARY KEY ("employeeId"),
    CONSTRAINT "employee_device_badges_code_shape" CHECK ("badgeCode" ~ '^[A-Za-z0-9]{1,24}$')
);

CREATE UNIQUE INDEX "timeclock_events_companyId_deviceKey_key" ON "timeclock_events"("companyId", "deviceKey");

CREATE INDEX "staff_conversations_companyId_lastMessageAt_idx" ON "staff_conversations"("companyId", "lastMessageAt");

CREATE UNIQUE INDEX "staff_conversations_id_companyId_key" ON "staff_conversations"("id", "companyId");

CREATE UNIQUE INDEX "staff_conversations_companyId_directKey_key" ON "staff_conversations"("companyId", "directKey");

CREATE INDEX "staff_participants_employeeId_companyId_idx" ON "staff_participants"("employeeId", "companyId");

CREATE UNIQUE INDEX "staff_participants_conversationId_employeeId_key" ON "staff_participants"("conversationId", "employeeId");

CREATE INDEX "staff_messages_conversationId_createdAt_idx" ON "staff_messages"("conversationId", "createdAt");

CREATE INDEX "staff_messages_companyId_idx" ON "staff_messages"("companyId");

CREATE UNIQUE INDEX "employee_device_badges_companyId_badgeCode_key" ON "employee_device_badges"("companyId", "badgeCode");

ALTER TABLE "staff_participants" ADD CONSTRAINT "staff_participants_conversationId_companyId_fkey"
  FOREIGN KEY ("conversationId", "companyId") REFERENCES "staff_conversations"("id", "companyId")
  ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "staff_participants" ADD CONSTRAINT "staff_participants_employeeId_companyId_fkey"
  FOREIGN KEY ("employeeId", "companyId") REFERENCES "employees"("id", "companyId")
  ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "staff_messages" ADD CONSTRAINT "staff_messages_conversationId_companyId_fkey"
  FOREIGN KEY ("conversationId", "companyId") REFERENCES "staff_conversations"("id", "companyId")
  ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "staff_messages" ADD CONSTRAINT "staff_messages_authorId_companyId_fkey"
  FOREIGN KEY ("authorId", "companyId") REFERENCES "employees"("id", "companyId")
  ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "employee_device_badges" ADD CONSTRAINT "employee_device_badges_employeeId_companyId_fkey"
  FOREIGN KEY ("employeeId", "companyId") REFERENCES "employees"("id", "companyId")
  ON DELETE RESTRICT ON UPDATE CASCADE;

INSERT INTO _prisma_migrations (id, checksum, finished_at, migration_name, logs, rolled_back_at, started_at, applied_steps_count)
VALUES (gen_random_uuid()::text, 'bf5733ef3e301aebbc4599b535f25113c05775b7c3a2ceedc74c8b959386c757', now(), '20261213090000_hr_messaging_device_badges', NULL, NULL, now(), 1);
COMMIT;
