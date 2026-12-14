import { createHash } from "node:crypto"
import { readBoundedBodyBytes } from "@/lib/http/bounded-body"
import type { PhotoStoragePort } from "./photo-storage.port"
import { WorksitePhotoDomainError } from "./photo.domain"
import { buildDeliveryMail, deliveryFilenames, DELIVERY_LOGO_CONTENT_ID } from "./photo-delivery-mail"

export const MAX_DELIVERY_PHOTOS = 100
// Leave room for base64 and MIME overhead in the provider's 40 MB email limit.
export const MAX_DELIVERY_BYTES = 24 * 1024 * 1024
// Un lot trop gros pour un seul e-mail est réparti sur plusieurs, dans la limite ci-dessous (durée de la requête).
export const MAX_DELIVERY_MAILS = 6
export const MAX_BATCH_PHOTOS = 400

export interface DeliveryPhoto {
  id: string
  driveFileId: string
  mimeType: string
  sizeBytes: number
  sha256: string
  deliveryClaim: string | null
  /** Renseignés par la route pour nommer les pièces jointes et décrire le lot dans l'e-mail. */
  truckMatricule?: string | null
  phase?: string | null
  shotAt?: Date | string | null
  takenByName?: string | null
}

export interface DeliveryCompany { name: string | null; logoPng: Buffer | null }

export interface DeliveryBatch {
  worksiteName: string
  recipients: Array<{ label: string | null; email: string }>
  photos: DeliveryPhoto[]
  /** Entreprise émettrice (logo d'en-tête, signature). Hors empreinte du lot : n'invalide pas un aperçu relu. */
  company?: DeliveryCompany | null
}

export interface DeliveryMessage {
  to: string[]
  subject: string
  text: string
  html: string
  attachments: Array<{ filename: string; content: string; contentId?: string }>
}

export interface DeliveryDeps {
  storage: Pick<PhotoStoragePort, "download">
  /** `snapshot` = empreinte de l'e-mail à envoyer (le premier e-mail du lot encore en attente). */
  claim(snapshot: string): Promise<string>
  send(message: DeliveryMessage, claim: string): Promise<{ acceptedId: string } | { rejected: true }>
  release(claim: string): Promise<void>
  finish(claim: string, recipients: string[], acceptedId: string, photoCount: number): Promise<void>
}

/**
 * Répartition du lot en e-mails, dans l'ordre : chaque e-mail tient dans la limite de taille et de nombre de pièces
 * jointes. Un seul e-mail si tout passe. `null` si une photo dépasse à elle seule la limite d'un e-mail.
 */
export function planDeliveryMails<T extends { sizeBytes: number }>(photos: readonly T[]): T[][] | null {
  const mails: T[][] = []
  let current: T[] = []
  let bytes = 0
  for (const photo of photos) {
    if (photo.sizeBytes > MAX_DELIVERY_BYTES) return null
    if (current.length && (current.length >= MAX_DELIVERY_PHOTOS || bytes + photo.sizeBytes > MAX_DELIVERY_BYTES)) {
      mails.push(current)
      current = []
      bytes = 0
    }
    current.push(photo)
    bytes += photo.sizeBytes
  }
  if (current.length) mails.push(current)
  return mails
}

/** Nombre d'e-mails nécessaires pour le lot (0 si vide ou impossible). */
export function deliveryMailCount(batch: DeliveryBatch): number {
  return planDeliveryMails(batch.photos)?.length ?? 0
}

export function deliverySnapshot(batch: DeliveryBatch): string {
  return createHash("sha256").update(JSON.stringify([
    batch.worksiteName,
    batch.recipients.map(({ label, email }) => [label, email]),
    batch.photos.map(({ id, deliveryClaim }) => [id, deliveryClaim]),
  ])).digest("hex")
}

export function deliveryBlock(batch: DeliveryBatch): string | null {
  if (batch.photos.some(({ deliveryClaim }) => deliveryClaim)) return "DELIVERY_PENDING"
  if (!batch.recipients.length) return "DELIVERY_NO_RECIPIENTS"
  if (!batch.photos.length) return "DELIVERY_NO_PHOTOS"
  const mails = batch.photos.length > MAX_BATCH_PHOTOS ? null : planDeliveryMails(batch.photos)
  if (!mails || mails.length > MAX_DELIVERY_MAILS) return "DELIVERY_TOO_LARGE"
  return null
}

/**
 * Sous verrou, juste avant l'envoi d'un e-mail : le premier e-mail du lot encore en attente doit être exactement celui
 * qui a été préparé (mêmes photos, mêmes destinataires). Renvoie ses photos.
 */
export function assertDeliveryMail(current: DeliveryBatch, expected: string): DeliveryPhoto[] {
  if (current.photos.some(({ deliveryClaim }) => deliveryClaim)) throw new WorksitePhotoDomainError("DELIVERY_PENDING", 409)
  const head = planDeliveryMails(current.photos)?.[0] ?? []
  if (!head.length || expected !== deliverySnapshot({ ...current, photos: head })) throw new WorksitePhotoDomainError("DELIVERY_CHANGED", 409)
  if (!current.recipients.length) throw new WorksitePhotoDomainError("DELIVERY_NO_RECIPIENTS", 409)
  return head
}

export function assertDeliverySnapshot(batch: DeliveryBatch, expected: string): void {
  if (expected !== deliverySnapshot(batch)) throw new WorksitePhotoDomainError("DELIVERY_CHANGED", 409)
  const block = deliveryBlock(batch)
  if (block) throw new WorksitePhotoDomainError(block, 409)
}

export interface DeliveryResult {
  photoCount: number
  mailCount: number
  /** Photos restées en attente parce qu'un e-mail suivant a échoué après un premier envoi réussi. */
  remainingPhotos?: number
}

/**
 * Envoie le lot relu : un seul e-mail s'il tient dans la limite, sinon plusieurs à la suite (« 1/2 », « 2/2 »…).
 * Chaque e-mail a sa propre réservation : un échec en cours de route laisse les e-mails déjà partis marqués envoyés et
 * les photos restantes en attente, à renvoyer d'un clic.
 */
export async function deliverWorksitePhotos(
  companyId: string,
  batch: DeliveryBatch,
  expected: string,
  deps: DeliveryDeps,
): Promise<DeliveryResult> {
  assertDeliverySnapshot(batch, expected)
  const mails = planDeliveryMails(batch.photos) ?? []
  const allNames = deliveryFilenames(batch.worksiteName, batch.photos)
  let done = 0
  for (const [index, photos] of mails.entries()) {
    const filenames = allNames.slice(done, done + photos.length)
    try {
      await deliverOneMail(companyId, { ...batch, photos }, filenames, mails.length > 1 ? { index: index + 1, total: mails.length } : null, deps)
    } catch (error) {
      if (index === 0) throw error
      return { photoCount: done, mailCount: index, remainingPhotos: batch.photos.length - done }
    }
    done += photos.length
  }
  return { photoCount: done, mailCount: mails.length }
}

async function deliverOneMail(
  companyId: string,
  batch: DeliveryBatch,
  filenames: string[],
  part: { index: number; total: number } | null,
  deps: DeliveryDeps,
): Promise<void> {
  const attachments: DeliveryMessage["attachments"] = []

  for (const [index, photo] of batch.photos.entries()) {
    const download = await deps.storage.download(companyId, photo.driveFileId)
    const bytes = await readBoundedBodyBytes(new Request("https://local.invalid", {
      method: "POST", body: download.stream, duplex: "half",
    } as RequestInit), photo.sizeBytes, {
      sizeCode: "PHOTO_CHECKSUM_MISMATCH",
    })
    if (bytes.length !== photo.sizeBytes || createHash("sha256").update(bytes).digest("hex") !== photo.sha256) {
      throw new WorksitePhotoDomainError("PHOTO_CHECKSUM_MISMATCH", 409)
    }
    attachments.push({ filename: filenames[index], content: Buffer.from(bytes).toString("base64") })
  }

  // Revalidate the reviewed batch after reading Drive. The durable claim survives a timeout or lost provider response.
  const claim = await deps.claim(deliverySnapshot(batch))
  const recipients = batch.recipients.map(({ email }) => email)
  const logo = batch.company?.logoPng ?? null
  const mail = buildDeliveryMail({ worksiteName: batch.worksiteName, company: { name: batch.company?.name, hasLogo: Boolean(logo) }, photos: batch.photos, filenames, part })
  let receipt: Awaited<ReturnType<DeliveryDeps["send"]>>
  try {
    receipt = await deps.send({
      to: recipients,
      ...mail,
      // Logo en dernier : image en ligne (cid) de l'en-tête, pas une photo du lot.
      attachments: logo ? [...attachments, { filename: "logo.png", content: logo.toString("base64"), contentId: DELIVERY_LOGO_CONTENT_ID }] : attachments,
    }, claim)
  } catch {
    throw new WorksitePhotoDomainError("DELIVERY_PENDING", 409)
  }

  if ("rejected" in receipt) {
    await deps.release(claim)
    throw new WorksitePhotoDomainError("DELIVERY_REJECTED", 502)
  }
  try {
    await deps.finish(claim, recipients, receipt.acceptedId, batch.photos.length)
  } catch {
    throw new WorksitePhotoDomainError("DELIVERY_PENDING", 409)
  }
}
