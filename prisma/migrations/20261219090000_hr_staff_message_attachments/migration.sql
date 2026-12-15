-- Heures RH, lot 18 — messagerie interne : une pièce jointe (PDF ou image) par message.
-- Additif : trois colonnes facultatives sur "staff_messages" (NULL partout au départ : aucun message existant n'est
-- modifié), une table "staff_message_files" pour le contenu du fichier, et des bornes de cohérence. Le contenu est
-- effacé explicitement avec son message (suppression par l'auteur, purge d'un an) : la clé étrangère refuse qu'un
-- message disparaisse en laissant son fichier (vérifiée en fin d'instruction). Aucune ligne existante n'est lue ni réécrite.
ALTER TABLE "staff_messages" ADD COLUMN "attachmentName" TEXT;

ALTER TABLE "staff_messages" ADD COLUMN "attachmentType" TEXT;

ALTER TABLE "staff_messages" ADD COLUMN "attachmentSize" INTEGER;

-- Une pièce jointe est décrite entièrement ou pas du tout : nom de 1 à 120 caractères, type autorisé, 3 Mo au plus.
-- Les IS NOT NULL sont explicites : sans eux, une seule colonne vide rendrait la règle « inconnue », donc acceptée.
ALTER TABLE "staff_messages"
  ADD CONSTRAINT "staff_messages_attachment_bound"
  CHECK (("attachmentName" IS NULL AND "attachmentType" IS NULL AND "attachmentSize" IS NULL)
      OR ("attachmentName" IS NOT NULL AND "attachmentType" IS NOT NULL AND "attachmentSize" IS NOT NULL
          AND char_length("attachmentName") BETWEEN 1 AND 120
          AND "attachmentType" IN ('application/pdf', 'image/jpeg', 'image/png', 'image/webp')
          AND "attachmentSize" BETWEEN 1 AND 3145728));

-- Un message vivant a un texte de 1 à 2000 caractères, ou un texte vide s'il porte une pièce jointe ;
-- un message supprimé n'a plus ni texte ni pièce jointe.
ALTER TABLE "staff_messages" DROP CONSTRAINT "staff_messages_body_bound";
ALTER TABLE "staff_messages"
  ADD CONSTRAINT "staff_messages_body_bound"
  CHECK (("deletedAt" IS NULL AND (char_length("body") BETWEEN 1 AND 2000 OR ("body" = '' AND "attachmentName" IS NOT NULL)))
      OR ("deletedAt" IS NOT NULL AND "body" = '' AND "attachmentName" IS NULL));

-- Contenu du fichier, à part pour ne jamais le relire en listant les messages.
CREATE TABLE "staff_message_files" (
    "messageId" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "bytes" BYTEA NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "staff_message_files_pkey" PRIMARY KEY ("messageId"),
    CONSTRAINT "staff_message_files_size_bound" CHECK (octet_length("bytes") BETWEEN 1 AND 3145728)
);

CREATE INDEX "staff_message_files_companyId_idx" ON "staff_message_files"("companyId");

ALTER TABLE "staff_message_files" ADD CONSTRAINT "staff_message_files_messageId_fkey" FOREIGN KEY ("messageId") REFERENCES "staff_messages"("id") ON DELETE NO ACTION ON UPDATE CASCADE;
