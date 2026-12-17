-- Affectations acceptées dès leur création (PR « Affectations sans confirmation »).
-- Une seule fois, après accord du gestionnaire : les affectations restées « en attente » passent « confirmées ».
-- Les refus ne sont pas touchés.
BEGIN;
UPDATE assignments a SET status = 'CONFIRMED', "updatedAt" = now()
FROM worksites w
WHERE w.id = a."worksiteId" AND w."companyId" = 'cmvl0yv6q000ye4yjxs2mggy8' AND a.status = 'PENDING';
DO $g$ BEGIN
  IF EXISTS (SELECT 1 FROM assignments a JOIN worksites w ON w.id = a."worksiteId"
             WHERE w."companyId" = 'cmvl0yv6q000ye4yjxs2mggy8' AND a.status = 'PENDING') THEN
    RAISE EXCEPTION 'Il reste des affectations en attente';
  END IF;
END $g$;
COMMIT;
