import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { test } from "node:test"
import {
  assertDeliveryMail, deliverWorksitePhotos, deliveryBlock, deliveryMailCount, deliverySnapshot, planDeliveryMails,
  MAX_BATCH_PHOTOS, MAX_DELIVERY_BYTES, MAX_DELIVERY_MAILS, MAX_DELIVERY_PHOTOS,
  type DeliveryBatch, type DeliveryDeps, type DeliveryMessage,
} from "../../src/lib/worksite-photos/photo-delivery.service"

function fixture() {
  const bytes = Buffer.from("synthetic photo")
  const batch: DeliveryBatch = {
    worksiteName: "Chantier de test",
    recipients: [{ label: "Essai", email: "client@example.test" }, { label: null, email: "contact@example.test" }],
    photos: ["photo-1", "photo-2"].map((id) => ({
      id, driveFileId: id, mimeType: "image/jpeg", sizeBytes: bytes.length,
      sha256: createHash("sha256").update(bytes).digest("hex"), deliveryClaim: null,
    })),
  }
  const calls: string[] = []
  const messages: DeliveryMessage[] = []
  const deps: DeliveryDeps = {
    storage: {
      async download(companyId, fileId) {
        calls.push(`read:${companyId}:${fileId}`)
        return {
          stream: new ReadableStream({ start(controller) { controller.enqueue(bytes); controller.close() } }),
          contentType: "image/jpeg", contentLength: bytes.length,
        }
      },
    },
    async claim(snapshot) {
      if (snapshot !== deliverySnapshot(batch)) throw new Error("stale snapshot")
      calls.push("claim")
      return "batch-1"
    },
    async send(message, claim) {
      calls.push(`send:${claim}`)
      messages.push(message)
      return { acceptedId: "synthetic-receipt" }
    },
    async release(claim) { calls.push(`release:${claim}`) },
    async finish(claim, recipients, acceptedId) {
      calls.push(`finish:${claim}:${acceptedId}`)
      assert.deepEqual(recipients, batch.recipients.map(({ email }) => email))
    },
  }
  return { batch, deps, calls, messages, bytes }
}

test("sends one synthetic message containing every approved photo and reviewed recipient", async () => {
  const { batch, deps, calls, messages, bytes } = fixture()
  assert.deepEqual(await deliverWorksitePhotos("company-1", batch, deliverySnapshot(batch), deps), { photoCount: 2, mailCount: 1 })
  assert.deepEqual(calls, ["read:company-1:photo-1", "read:company-1:photo-2", "claim", "send:batch-1", "finish:batch-1:synthetic-receipt"])
  assert.equal(messages.length, 1)
  assert.deepEqual(messages[0].to, ["client@example.test", "contact@example.test"])
  assert.deepEqual(messages[0].attachments.map(({ content }) => content), [bytes.toString("base64"), bytes.toString("base64")])
})

test("requires a fresh confirmation when a recipient or photo changes", async () => {
  const { batch, deps, calls } = fixture()
  const reviewed = deliverySnapshot(batch)
  batch.recipients[0].email = "other@example.test"
  await assert.rejects(deliverWorksitePhotos("company-1", batch, reviewed, deps), { code: "DELIVERY_CHANGED" })
  assert.deepEqual(calls, [])
  const fresh = deliverySnapshot(batch)
  batch.photos.pop()
  await assert.rejects(deliverWorksitePhotos("company-1", batch, fresh, deps), { code: "DELIVERY_CHANGED" })
  assert.deepEqual(calls, [])
})

test("a concurrent claim or a change during download stops the send", async () => {
  const { batch, deps, messages } = fixture()
  deps.claim = async () => { throw new Error("Conflict") }
  await assert.rejects(deliverWorksitePhotos("company-1", batch, deliverySnapshot(batch), deps), /Conflict/)
  assert.deepEqual(messages, [])
})

test("refuses empty, oversized, reserved and altered batches before mail", async () => {
  const { batch, deps, calls } = fixture()
  assert.equal(deliveryBlock({ ...batch, recipients: [] }), "DELIVERY_NO_RECIPIENTS")
  assert.equal(deliveryBlock({ ...batch, photos: [] }), "DELIVERY_NO_PHOTOS")
  batch.photos[0].sizeBytes = MAX_DELIVERY_BYTES + 1
  assert.equal(deliveryBlock(batch), "DELIVERY_TOO_LARGE")
  batch.photos[0].deliveryClaim = "batch-1"
  assert.equal(deliveryBlock(batch), "DELIVERY_PENDING")
  const altered = fixture()
  altered.batch.photos[0].sha256 = "bad-checksum"
  await assert.rejects(deliverWorksitePhotos("company-1", altered.batch, deliverySnapshot(altered.batch), altered.deps), { code: "PHOTO_CHECKSUM_MISMATCH" })
  assert.deepEqual(altered.calls, ["read:company-1:photo-1"])
  assert.deepEqual(calls, [])
})

test("a definite refusal releases the batch, an uncertain outcome never releases or finishes it", async () => {
  const { batch, deps, calls } = fixture()
  deps.send = async () => ({ rejected: true })
  await assert.rejects(deliverWorksitePhotos("company-1", batch, deliverySnapshot(batch), deps), { code: "DELIVERY_REJECTED" })
  assert.equal(calls.at(-1), "release:batch-1")
  calls.length = 0
  deps.send = async () => { throw new Error("Timeout") }
  await assert.rejects(deliverWorksitePhotos("company-1", batch, deliverySnapshot(batch), deps), { code: "DELIVERY_PENDING" })
  assert.equal(calls.at(-1), "claim")
})

test("an accepted message followed by a database failure remains reserved for reconciliation", async () => {
  const { batch, deps, calls } = fixture()
  deps.finish = async () => { throw new Error("Database unavailable") }
  await assert.rejects(deliverWorksitePhotos("company-1", batch, deliverySnapshot(batch), deps), { code: "DELIVERY_PENDING" })
  assert.equal(calls.at(-1), "send:batch-1")
})

// ─── Lot trop gros pour un seul e-mail : réparti sur plusieurs ───────────────

const MIO = 1024 * 1024
const sized = (sizes: number[]) => sizes.map((sizeBytes, i) => ({ id: `p${i}`, sizeBytes }))

test("répartition : un seul e-mail si tout passe, sinon plusieurs, dans l'ordre et sous la limite", () => {
  assert.deepEqual(planDeliveryMails(sized([10 * MIO, 14 * MIO]))?.map((m) => m.map((p) => p.id)), [["p0", "p1"]])
  assert.deepEqual(planDeliveryMails(sized([10 * MIO, 10 * MIO, 10 * MIO, 20 * MIO, 4 * MIO]))?.map((m) => m.map((p) => p.id)), [["p0", "p1"], ["p2"], ["p3", "p4"]])
  for (const mail of planDeliveryMails(sized(Array.from({ length: 60 }, (_, i) => (1 + (i % 5)) * MIO))) ?? []) {
    assert.ok(mail.reduce((sum, p) => sum + p.sizeBytes, 0) <= MAX_DELIVERY_BYTES)
  }
  assert.deepEqual(planDeliveryMails(sized(Array.from({ length: MAX_DELIVERY_PHOTOS + 1 }, () => 10)))?.map((m) => m.length), [MAX_DELIVERY_PHOTOS, 1])
  assert.deepEqual(planDeliveryMails([]), [])
  assert.equal(planDeliveryMails(sized([MAX_DELIVERY_BYTES + 1])), null)
})

test("blocage : un lot de plus de 24 Mio n'est plus refusé ; seuls les lots démesurés le sont", () => {
  const { batch } = fixture()
  const big = (sizes: number[]) => ({ ...batch, photos: sizes.map((sizeBytes, i) => ({ ...batch.photos[0], id: `p${i}`, sizeBytes })) })
  assert.equal(deliveryBlock(big([20 * MIO, 20 * MIO, 20 * MIO])), null)
  assert.equal(deliveryMailCount(big([20 * MIO, 20 * MIO, 20 * MIO])), 3)
  assert.equal(deliveryBlock(big(Array.from({ length: MAX_DELIVERY_MAILS + 1 }, () => 20 * MIO))), "DELIVERY_TOO_LARGE")
  assert.equal(deliveryBlock(big(Array.from({ length: MAX_BATCH_PHOTOS + 1 }, () => 10))), "DELIVERY_TOO_LARGE")
})

function bigFixture(failOnMail?: number) {
  const bytes = Buffer.alloc(10 * MIO, 7)
  const sha256 = createHash("sha256").update(bytes).digest("hex")
  const batch: DeliveryBatch = {
    worksiteName: "GOLF DU BOURGENAY",
    recipients: [{ label: null, email: "travaux@example.test" }],
    photos: [0, 1, 2, 3, 4].map((i) => ({ id: `p${i}`, driveFileId: `p${i}`, mimeType: "image/jpeg", sizeBytes: bytes.length, sha256, deliveryClaim: null, truckMatricule: "FQ-643-VZ", phase: "AFTER" })),
  }
  // « Base » : les photos encore en attente ; la réservation revérifie le premier e-mail du reste, comme la route.
  let pendingPhotos = [...batch.photos]
  let reserved: string[] = []
  const messages: DeliveryMessage[] = []
  const finished: number[] = []
  const deps: DeliveryDeps = {
    storage: { async download() { return { stream: new ReadableStream({ start(c) { c.enqueue(bytes); c.close() } }), contentType: "image/jpeg", contentLength: bytes.length } } },
    async claim(snapshot) {
      reserved = assertDeliveryMail({ ...batch, photos: pendingPhotos }, snapshot).map(({ id }) => id)
      return `claim-${messages.length + 1}`
    },
    async send(message) {
      if (failOnMail === messages.length + 1) throw new Error("Timeout")
      messages.push(message)
      return { acceptedId: `ok-${messages.length}` }
    },
    async release() {},
    async finish(_claim, _recipients, _acceptedId, photoCount) {
      assert.equal(photoCount, reserved.length)
      finished.push(photoCount)
      pendingPhotos = pendingPhotos.filter(({ id }) => !reserved.includes(id))
    },
  }
  return { batch, deps, messages, finished, pending: () => pendingPhotos.map(({ id }) => id) }
}

test("50 Mio de photos : trois e-mails numérotés, chaque photo jointe une seule fois, noms uniques sur l'ensemble", async () => {
  const { batch, deps, messages, finished, pending } = bigFixture()
  assert.deepEqual(await deliverWorksitePhotos("c", batch, deliverySnapshot(batch), deps), { photoCount: 5, mailCount: 3 })
  assert.deepEqual(finished, [2, 2, 1])
  assert.deepEqual(pending(), [])
  assert.deepEqual(messages.map((m) => m.subject), [1, 2, 3].map((n) => `Photos du chantier — GOLF DU BOURGENAY (${n}/3)`))
  const names = messages.flatMap((m) => m.attachments.map((a) => a.filename))
  assert.deepEqual(names, [1, 2, 3, 4, 5].map((n) => `GOLF-DU-BOURGENAY_FQ-643-VZ_Apres_${n}.jpg`))
  assert.match(messages[1].text, /réparties sur 3 e-mails : celui-ci est le 2 sur 3/)
  assert.match(messages[1].html, /celui-ci est le 2 sur 3/)
  for (const m of messages) assert.deepEqual(m.to, ["travaux@example.test"])
})

test("échec au 2e e-mail : le 1er reste envoyé, le reste est signalé à renvoyer, sans doublon", async () => {
  const { batch, deps, messages, finished, pending } = bigFixture(2)
  assert.deepEqual(await deliverWorksitePhotos("c", batch, deliverySnapshot(batch), deps), { photoCount: 2, mailCount: 1, remainingPhotos: 3 })
  assert.equal(messages.length, 1)
  assert.deepEqual(finished, [2])
  assert.deepEqual(pending(), ["p2", "p3", "p4"])
})

test("réservation d'un e-mail : refusée si le reste du lot a changé ou est déjà réservé", () => {
  const { batch } = fixture()
  const expected = deliverySnapshot(batch)
  assert.deepEqual(assertDeliveryMail(batch, expected).map(({ id }) => id), ["photo-1", "photo-2"])
  assert.throws(() => assertDeliveryMail({ ...batch, photos: batch.photos.slice(1) }, expected), { code: "DELIVERY_CHANGED" })
  assert.throws(() => assertDeliveryMail({ ...batch, photos: [] }, expected), { code: "DELIVERY_CHANGED" })
  assert.throws(() => assertDeliveryMail({ ...batch, photos: batch.photos.map((p) => ({ ...p, deliveryClaim: "x" })) }, expected), { code: "DELIVERY_PENDING" })
})

test("un seul e-mail : objet et texte inchangés, sans numérotation", async () => {
  const { batch, deps, messages } = fixture()
  await deliverWorksitePhotos("company-1", batch, deliverySnapshot(batch), deps)
  assert.equal(messages[0].subject, "Photos du chantier — Chantier de test")
  assert.doesNotMatch(messages[0].text + messages[0].html, /réparties sur/)
})
