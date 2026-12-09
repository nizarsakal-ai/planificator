-- Heures RH, lot 16 — messagerie interne : l'auteur peut modifier ou supprimer son message.
-- Additif : deux colonnes facultatives sur "staff_messages" (NULL partout au départ : aucun message existant n'est
-- modifié ni supprimé), la borne du texte élargie pour accepter le texte vide d'un message supprimé, et deux bornes
-- de cohérence. Aucune ligne existante n'est lue ni réécrite.
ALTER TABLE "staff_messages" ADD COLUMN "editedAt" TIMESTAMP(3);

ALTER TABLE "staff_messages" ADD COLUMN "deletedAt" TIMESTAMP(3);

-- Un message vivant garde un texte de 1 à 2000 caractères ; un message supprimé n'a plus de texte.
ALTER TABLE "staff_messages" DROP CONSTRAINT "staff_messages_body_bound";
ALTER TABLE "staff_messages"
  ADD CONSTRAINT "staff_messages_body_bound"
  CHECK (("deletedAt" IS NULL AND char_length("body") BETWEEN 1 AND 2000) OR ("deletedAt" IS NOT NULL AND "body" = ''));

-- Une modification ou une suppression ne précède jamais l'envoi ; un message supprimé n'est plus « modifié ».
ALTER TABLE "staff_messages"
  ADD CONSTRAINT "staff_messages_change_after_creation"
  CHECK (("editedAt" IS NULL OR "editedAt" >= "createdAt") AND ("deletedAt" IS NULL OR "deletedAt" >= "createdAt"));

ALTER TABLE "staff_messages"
  ADD CONSTRAINT "staff_messages_deleted_not_edited"
  CHECK ("deletedAt" IS NULL OR "editedAt" IS NULL);
