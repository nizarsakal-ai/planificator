import assert from "node:assert/strict"
import { test } from "node:test"
import { administrationRecipients, companyNotificationAddress } from "@/lib/notifications/notification-address"

const db = (value: string | null | undefined) => ({ companySettings: { findUnique: async (q: { where: { companyId: string } }) =>
  q.where.companyId !== "co1" || value === undefined ? null : { notificationEmail: value } } }) as never

test("adresse choisie : un seul destinataire, les comptes ne reçoivent plus ces e-mails", async () => {
  assert.deepEqual(await administrationRecipients(db(" Contact@Exemple.test "), "co1", ["a@x.test", "b@x.test"]), ["contact@exemple.test"])
})
test("sans adresse : comptes, sans doublon, vide ni adresse fictive ; une autre société n'est pas concernée", async () => {
  const accounts = ["A@x.test", "a@x.test", null, "", "fiche@import.invalid", "b@x.test"]
  for (const value of [null, "  ", undefined]) assert.deepEqual(await administrationRecipients(db(value), "co1", accounts), ["a@x.test", "b@x.test"])
  assert.deepEqual(await administrationRecipients(db("contact@exemple.test"), "co2", ["b@x.test"]), ["b@x.test"])
})
test("lecture impossible : retour aux comptes, aucun e-mail perdu", async () => {
  const broken = { companySettings: { findUnique: async () => { throw new Error("base") } } } as never
  assert.equal(await companyNotificationAddress(broken, "co1"), null)
  assert.deepEqual(await administrationRecipients(broken, "co1", ["b@x.test"]), ["b@x.test"])
})
