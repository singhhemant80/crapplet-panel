-- When a service was suspended / terminated, to the minute — kept by the database itself so every
-- path (automation, staff, customers, resellers, imports) records it the same way.
ALTER TABLE "Service" ADD COLUMN IF NOT EXISTS "suspendedAt" TIMESTAMP(3);

-- services suspended today: the last successful suspend in their provisioning log, else the last change
UPDATE "Service" s SET "suspendedAt" = COALESCE(
  (SELECT max(l."createdAt") FROM "ProvisioningLog" l WHERE l."serviceId" = s.id AND l.action = 'suspend' AND l.success),
  s."updatedAt")
WHERE s.status = 'SUSPENDED' AND s."suspendedAt" IS NULL;

-- ended services with no end date: the terminate in their log, else the last change
UPDATE "Service" s SET "terminationDate" = COALESCE(
  (SELECT max(l."createdAt") FROM "ProvisioningLog" l WHERE l."serviceId" = s.id AND l.action = 'terminate' AND l.success),
  s."updatedAt")
WHERE s.status IN ('TERMINATED', 'CANCELLED') AND s."terminationDate" IS NULL;

-- (timestamps are stored in UTC, like Prisma writes them, whatever the server's time zone)
CREATE OR REPLACE FUNCTION service_status_times() RETURNS trigger AS $$
BEGIN
  IF NEW.status = 'SUSPENDED' THEN
    IF NEW."suspendedAt" IS NULL OR (TG_OP = 'UPDATE' AND OLD.status IS DISTINCT FROM 'SUSPENDED' AND NEW."suspendedAt" IS NOT DISTINCT FROM OLD."suspendedAt") THEN
      NEW."suspendedAt" := now() AT TIME ZONE 'UTC';
    END IF;
  ELSE
    NEW."suspendedAt" := NULL;
  END IF;
  IF NEW.status IN ('TERMINATED', 'CANCELLED') AND NEW."terminationDate" IS NULL
     AND (TG_OP = 'INSERT' OR OLD.status IS DISTINCT FROM NEW.status) THEN
    NEW."terminationDate" := now() AT TIME ZONE 'UTC';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS service_status_times ON "Service";
CREATE TRIGGER service_status_times BEFORE INSERT OR UPDATE ON "Service"
  FOR EACH ROW EXECUTE FUNCTION service_status_times();
