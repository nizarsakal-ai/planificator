-- 08/12/2026 — Heures RH, lot 3 : badgeages multiples, tablettes de pointage, codes personnels et présences validées.
-- Migration ADDITIVE : trois types et quatre tables neufs, aucune table existante modifiée, aucune donnée lue ni écrite.
-- Sans ces tables, les écrans du lot (drapeau HR_ATTENDANCE_ENABLED, désactivé par défaut) restent simplement fermés.
CREATE TYPE "PunchDirection" AS ENUM ('IN', 'OUT');

CREATE TYPE "PunchSource" AS ENUM ('PHONE', 'KIOSK', 'MANUAL');

CREATE TYPE "AttendanceStatus" AS ENUM ('PRESENT', 'LATE', 'ABSENT', 'EXCUSED');

CREATE TABLE "kiosk_devices" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "keyHash" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastSeenAt" TIMESTAMP(3),
    "revokedAt" TIMESTAMP(3),
    "revokedById" TEXT,

    CONSTRAINT "kiosk_devices_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "kiosk_devices_name_bound" CHECK (char_length("name") BETWEEN 1 AND 80),
    CONSTRAINT "kiosk_devices_key_shape" CHECK ("keyHash" ~ '^[0-9a-f]{64}$')
);

CREATE TABLE "timeclock_events" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "at" TIMESTAMP(3) NOT NULL,
    "day" DATE NOT NULL,
    "direction" "PunchDirection" NOT NULL,
    "source" "PunchSource" NOT NULL,
    "lat" DOUBLE PRECISION,
    "lng" DOUBLE PRECISION,
    "kioskId" TEXT,
    "note" TEXT,
    "createdById" TEXT,
    "voidedAt" TIMESTAMP(3),
    "voidedById" TEXT,
    "voidReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "timeclock_events_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "timeclock_events_position_bound" CHECK (("lat" IS NULL AND "lng" IS NULL) OR ("lat" IS NOT NULL AND "lng" IS NOT NULL AND "lat" BETWEEN -90 AND 90 AND "lng" BETWEEN -180 AND 180)),
    CONSTRAINT "timeclock_events_kiosk_source" CHECK (("source" = 'KIOSK') = ("kioskId" IS NOT NULL)),
    CONSTRAINT "timeclock_events_manual_traced" CHECK ("source" <> 'MANUAL' OR ("createdById" IS NOT NULL AND "note" IS NOT NULL AND char_length("note") BETWEEN 1 AND 300)),
    CONSTRAINT "timeclock_events_void_traced" CHECK (("voidedAt" IS NULL AND "voidedById" IS NULL AND "voidReason" IS NULL) OR ("voidedAt" IS NOT NULL AND "voidedById" IS NOT NULL AND "voidReason" IS NOT NULL AND char_length("voidReason") BETWEEN 1 AND 300))
);

CREATE TABLE "employee_kiosk_pins" (
    "employeeId" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "pinHash" TEXT NOT NULL,
    "failedAttempts" INTEGER NOT NULL DEFAULT 0,
    "lockedUntil" TIMESTAMP(3),
    "updatedById" TEXT NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "employee_kiosk_pins_pkey" PRIMARY KEY ("employeeId"),
    CONSTRAINT "employee_kiosk_pins_attempts_bound" CHECK ("failedAttempts" BETWEEN 0 AND 1000)
);

CREATE TABLE "attendance_days" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "day" DATE NOT NULL,
    "status" "AttendanceStatus" NOT NULL,
    "plannedMinutes" INTEGER NOT NULL,
    "workedMinutes" INTEGER NOT NULL,
    "lateMinutes" INTEGER NOT NULL,
    "note" TEXT,
    "validatedById" TEXT NOT NULL,
    "validatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "attendance_days_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "attendance_days_minutes_bound" CHECK ("plannedMinutes" BETWEEN 0 AND 1440 AND "workedMinutes" BETWEEN 0 AND 2880 AND "lateMinutes" BETWEEN 0 AND 1440),
    CONSTRAINT "attendance_days_note_bound" CHECK ("note" IS NULL OR char_length("note") BETWEEN 1 AND 300)
);

CREATE UNIQUE INDEX "kiosk_devices_keyHash_key" ON "kiosk_devices"("keyHash");

CREATE INDEX "kiosk_devices_companyId_idx" ON "kiosk_devices"("companyId");

CREATE INDEX "timeclock_events_employeeId_companyId_day_idx" ON "timeclock_events"("employeeId", "companyId", "day");

CREATE INDEX "timeclock_events_companyId_day_idx" ON "timeclock_events"("companyId", "day");

CREATE INDEX "timeclock_events_employeeId_at_idx" ON "timeclock_events"("employeeId", "at");

CREATE INDEX "employee_kiosk_pins_companyId_idx" ON "employee_kiosk_pins"("companyId");

CREATE UNIQUE INDEX "attendance_days_employeeId_day_key" ON "attendance_days"("employeeId", "day");

CREATE INDEX "attendance_days_companyId_day_idx" ON "attendance_days"("companyId", "day");

ALTER TABLE "kiosk_devices"
  ADD CONSTRAINT "kiosk_devices_companyId_fkey"
  FOREIGN KEY ("companyId") REFERENCES "companies"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "timeclock_events"
  ADD CONSTRAINT "timeclock_events_employeeId_companyId_fkey"
  FOREIGN KEY ("employeeId", "companyId") REFERENCES "employees"("id", "companyId")
  ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "timeclock_events"
  ADD CONSTRAINT "timeclock_events_kioskId_fkey"
  FOREIGN KEY ("kioskId") REFERENCES "kiosk_devices"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "employee_kiosk_pins"
  ADD CONSTRAINT "employee_kiosk_pins_employeeId_companyId_fkey"
  FOREIGN KEY ("employeeId", "companyId") REFERENCES "employees"("id", "companyId")
  ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "attendance_days"
  ADD CONSTRAINT "attendance_days_employeeId_companyId_fkey"
  FOREIGN KEY ("employeeId", "companyId") REFERENCES "employees"("id", "companyId")
  ON DELETE RESTRICT ON UPDATE CASCADE;
