-- IP history noise: an IP recorded as removed and then added back to the same service within two
-- minutes by the same source (two Virtualizor masters listing the same IP fought over it on each sync).
-- Nothing changed for the customer, so both rows go.
DELETE FROM "ServiceIpChange" r
USING "ServiceIpChange" a
WHERE r.action = 'REMOVED' AND a.action = 'ADDED'
  AND r."serviceId" = a."serviceId" AND r.address = a.address AND r.source = a.source
  AND a."createdAt" >= r."createdAt" AND a."createdAt" < r."createdAt" + interval '2 minutes';

-- the ADDED half of each pair (its REMOVED partner is gone now): an ADDED for an IP the history
-- already shows on the service is a duplicate
DELETE FROM "ServiceIpChange" x
WHERE x.action = 'ADDED'
  AND EXISTS (
    SELECT 1 FROM "ServiceIpChange" p
    WHERE p."serviceId" = x."serviceId" AND p.address = x.address AND p."createdAt" < x."createdAt"
      AND p.action IN ('ADDED', 'BASELINE')
      AND NOT EXISTS (SELECT 1 FROM "ServiceIpChange" q WHERE q."serviceId" = x."serviceId" AND q.address = x.address AND q.action = 'REMOVED' AND q."createdAt" > p."createdAt" AND q."createdAt" < x."createdAt")
  );
