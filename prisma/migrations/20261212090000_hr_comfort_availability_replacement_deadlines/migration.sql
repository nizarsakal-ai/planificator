-- 08/12/2026 — Heures RH, lot 5 : disponibilités déclarées, créneau à remplacer, échéances des salariés et leurs rappels.
-- Migration ADDITIVE : deux valeurs de plus dans "NotificationType" (non utilisées ici, aucune ligne touchée), une colonne
-- "toReplace" sur "work_shifts" (faux par défaut, aucune ligne réécrite), trois tables neuves. Aucune donnée lue ni écrite.
-- Sans elles, les écrans du lot (drapeau HR_COMFORT_ENABLED, désactivé par défaut) restent simplement fermés.
ALTER TYPE "NotificationType" ADD VALUE IF NOT EXISTS 'EMPLOYEE_DEADLINE_EXPIRING';

ALTER TYPE "NotificationType" ADD VALUE IF NOT EXISTS 'EMPLOYEE_DEADLINE_EXPIRED';

ALTER TABLE "work_shifts" ADD COLUMN "toReplace" BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE "employee_availabilities" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "weekday" INTEGER NOT NULL,
    "startMinute" INTEGER NOT NULL,
    "endMinute" INTEGER NOT NULL,
    "updatedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "employee_availabilities_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "employee_availabilities_weekday_bound" CHECK ("weekday" BETWEEN 1 AND 7),
    CONSTRAINT "employee_availabilities_range_bound" CHECK ("startMinute" >= 0 AND "startMinute" < "endMinute" AND "endMinute" <= 1440)
);

CREATE TABLE "employee_deadlines" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "dueDate" DATE NOT NULL,
    "note" TEXT,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "employee_deadlines_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "employee_deadlines_label_bound" CHECK (char_length("label") BETWEEN 1 AND 120),
    CONSTRAINT "employee_deadlines_note_bound" CHECK ("note" IS NULL OR char_length("note") BETWEEN 1 AND 300),
    CONSTRAINT "employee_deadlines_date_bound" CHECK ("dueDate" BETWEEN DATE '2000-01-01' AND DATE '2100-12-31')
);

CREATE TABLE "employee_deadline_reminders" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "deadlineId" TEXT NOT NULL,
    "dueDate" DATE NOT NULL,
    "thresholdDays" INTEGER NOT NULL,
    "recipientUserId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "employee_deadline_reminders_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "employee_deadline_reminders_threshold_known" CHECK ("thresholdDays" IN (30, 7, 0))
);

CREATE INDEX "employee_availabilities_employeeId_companyId_weekday_idx" ON "employee_availabilities"("employeeId", "companyId", "weekday");

CREATE INDEX "employee_availabilities_companyId_idx" ON "employee_availabilities"("companyId");

CREATE INDEX "employee_deadlines_companyId_dueDate_idx" ON "employee_deadlines"("companyId", "dueDate");

CREATE INDEX "employee_deadlines_employeeId_companyId_idx" ON "employee_deadlines"("employeeId", "companyId");

CREATE UNIQUE INDEX "employee_deadlines_id_companyId_key" ON "employee_deadlines"("id", "companyId");

CREATE INDEX "employee_deadline_reminders_companyId_idx" ON "employee_deadline_reminders"("companyId");

CREATE UNIQUE INDEX "employee_deadline_reminders_deadlineId_dueDate_thresholdDay_key" ON "employee_deadline_reminders"("deadlineId", "dueDate", "thresholdDays", "recipientUserId");

ALTER TABLE "employee_availabilities" ADD CONSTRAINT "employee_availabilities_employeeId_companyId_fkey"
  FOREIGN KEY ("employeeId", "companyId") REFERENCES "employees"("id", "companyId")
  ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "employee_deadlines" ADD CONSTRAINT "employee_deadlines_employeeId_companyId_fkey"
  FOREIGN KEY ("employeeId", "companyId") REFERENCES "employees"("id", "companyId")
  ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "employee_deadline_reminders" ADD CONSTRAINT "employee_deadline_reminders_deadlineId_companyId_fkey"
  FOREIGN KEY ("deadlineId", "companyId") REFERENCES "employee_deadlines"("id", "companyId")
  ON DELETE RESTRICT ON UPDATE CASCADE;
