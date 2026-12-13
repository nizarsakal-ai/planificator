/**
 * Signature du contrat avec code sur une base PostgreSQL JETABLE, jeu SYNTHÉTIQUE, transport e-mail factice (aucun envoi
 * réel) : drapeau éteint = lot 10 inchangé ; code envoyé, seule l'empreinte stockée ; limite d'envoi ; essais comptés ;
 * code expiré ou réutilisé refusé ; sans adresse = NAME_ONLY ; contreseing réservé à un administrateur de la société ;
 * remise du PDF au salarié et date enregistrée ; PDF : les deux signatures.
 * Exécution : TEST_PG_ADMIN_URL=... sh tests/billing/pg/with-disposable-db.sh hr_contract_otp npm run test:hr-contract-signature:pg
 */
import assert from "node:assert/strict"
import { after, before, describe, it } from "node:test"
import { PrismaClient } from "@prisma/client"
import * as svc from "@/lib/hr-hours/staff.service"
import { countersign, deliverSignedContract, requestSignatureCode, signWithCode, type ContractSignatureDeps } from "@/lib/hr-hours/contract-signature.service"
import { COUNTERSIGN_ERRORS, DELIVERY_ERRORS, OTP_ERRORS } from "@/lib/hr-hours/contract-signature.core"
import { STAFF_ERRORS } from "@/lib/hr-hours/staff.core"

const db = new PrismaClient()
const ADMIN = { companyId: "coA", userId: "uA" }
const ADMIN2 = { companyId: "coA", userId: "uZ" }
const ADMIN_B = { companyId: "coB", userId: "uB" }
const LEO = { companyId: "coA", userId: "uL", employeeId: "eL" }
const INES = { companyId: "coA", userId: "uI", employeeId: "eI" }
const NOMAIL = { companyId: "coA", userId: "uN", employeeId: "eN" }
const ANA = { companyId: "coA", userId: "uA", employeeId: "eA" }
const T0 = new Date("2026-12-14T09:00:00Z")
const at = (s: number) => new Date(T0.getTime() + s * 1000)
const ok = <T>(r: { ok: true; value: T } | { ok: false; error: string }): T => { assert.ok(r.ok, r.ok ? "" : r.error); return (r as { ok: true; value: T }).value }
const err = (r: { ok: boolean; error?: string }) => { assert.equal(r.ok, false); return (r as { error: string }).error }
type Sent = { to: string; subject: string; text: string; idempotencyKey: string }
const deps = (sent: Sent[], o: Partial<ContractSignatureDeps> = {}): ContractSignatureDeps => ({ enabled: true, appUrl: "https://app.test", pepper: "pepper-test", send: async (m) => { sent.push(m) }, ...o })
const codeOf = (m: Sent) => (m.text.match(/: (\d{6})\n/) ?? [])[1] ?? ""
let leo = "", ines = "", nomail = "", ana = ""

before(async () => {
  for (const q of [
    `INSERT INTO companies(id,name,slug,"updatedAt") VALUES ('coA','Atelier Démo','a',now()),('coB','B','b',now())`,
    `INSERT INTO users(id,email,password,"updatedAt") VALUES ('uA','a@x.test','x',now()),('uZ','z@x.test','x',now()),('uL','l@x.test','x',now()),('uI','i@x.test','x',now()),('uN','sans-adresse-uN','x',now()),('uB','b@x.test','x',now())`,
    `INSERT INTO employees(id,"userId","companyId","firstName","lastName",role,active,"createdAt","updatedAt") VALUES
      ('eA','uA','coA','Ana','Martin','ADMIN',true,now(),now()),('eZ','uZ','coA','Zoé','Blanc','ADMIN',true,now(),now()),
      ('eL','uL','coA','Léo','Petit','EMPLOYEE',true,now(),now()),('eI','uI','coA','Inès','Roy','EMPLOYEE',true,now(),now()),
      ('eN','uN','coA','Noé','Sans','EMPLOYEE',true,now(),now()),('eB','uB','coB','Bob','Durand','ADMIN',true,now(),now())`,
    `INSERT INTO employee_contracts(id,"companyId","employeeId",type,"startDate","weeklyMinutes","createdById","updatedAt") VALUES
      ('cL','coA','eL','CDD','2026-12-14',1820,'uA',now()),('cI','coA','eI','CDI','2026-03-02',2100,'uA',now()),
      ('cN','coA','eN','CDI','2026-03-02',2100,'uA',now()),('cA','coA','eA','CDI','2026-01-05',2100,'uA',now())`,
  ]) await db.$executeRawUnsafe(q)
  leo = ok(await svc.requestSignature(db, ADMIN, "cL", { kind: "CONTRACT", title: "", body: "Texte du CDD." }, T0)).id
  ines = ok(await svc.requestSignature(db, ADMIN, "cI", { kind: "CONTRACT", title: "", body: "" }, T0)).id
  nomail = ok(await svc.requestSignature(db, ADMIN, "cN", { kind: "CONTRACT", title: "", body: "" }, T0)).id
  ana = ok(await svc.requestSignature(db, ADMIN2, "cA", { kind: "CONTRACT", title: "", body: "" }, T0)).id
})
after(async () => { await db.$disconnect() })

describe("drapeau éteint", () => {
  it("signature du lot 10 inchangée : aucun code, aucune preuve ajoutée", async () => {
    ok(await signWithCode(db, INES, ines, { name: "Inès Roy", accept: true, code: "" }, T0, { enabled: false, pepper: "" }))
    const s = await db.employeeContractSignature.findUniqueOrThrow({ where: { id: ines } })
    assert.equal(s.status, "SIGNED")
    assert.equal(s.signMethod, null)
    assert.equal(s.signerEmail, null)
    assert.equal(s.otpVerifiedAt, null)
    assert.equal(await db.contractSignatureOtp.count(), 0)
    const sent: Sent[] = []
    assert.equal(err(await requestSignatureCode(db, LEO, leo, T0, deps(sent, { enabled: false }))), OTP_ERRORS.noCode)
    assert.equal(sent.length, 0)
  })
})

describe("code par e-mail", () => {
  it("envoyé au compte du salarié ; seule l'empreinte est stockée ; jamais le code au journal", async () => {
    const sent: Sent[] = []
    assert.equal(ok(await requestSignatureCode(db, LEO, leo, T0, deps(sent))).email, "l@x.test")
    assert.equal(sent.length, 1)
    assert.equal(sent[0].to, "l@x.test")
    const code = codeOf(sent[0])
    assert.match(code, /^\d{6}$/)
    const rows = await db.$queryRawUnsafe<Record<string, unknown>[]>(`SELECT * FROM contract_signature_otps`)
    assert.equal(rows.length, 1)
    assert.ok(!JSON.stringify(rows).includes(code))
    const logs = await db.historyLog.findMany({ where: { entityId: leo } })
    assert.ok(!JSON.stringify(logs).includes(code))
  })
  it("une minute entre deux codes ; un autre salarié ne peut pas demander le code de Léo", async () => {
    const sent: Sent[] = []
    assert.equal(err(await requestSignatureCode(db, LEO, leo, at(30), deps(sent))), OTP_ERRORS.resendTooSoon)
    assert.equal(err(await requestSignatureCode(db, INES, leo, at(90), deps(sent))), STAFF_ERRORS.request)
    assert.equal(sent.length, 0)
  })
  it("échec du prestataire : code retiré, message clair", async () => {
    const r = await requestSignatureCode(db, LEO, leo, at(70), deps([], { send: async () => { throw new Error("prestataire") } }))
    assert.equal(err(r), OTP_ERRORS.mailFailed)
    assert.equal(await db.contractSignatureOtp.count({ where: { signatureId: leo } }), 1)
  })
  it("mauvais code : essai compté ; nom faux : aucun essai consommé ; 5 essais au plus", async () => {
    const sent: Sent[] = []
    ok(await requestSignatureCode(db, LEO, leo, at(130), deps(sent)))
    const good = codeOf(sent[0])
    const bad = good === "000000" ? "111111" : "000000"
    assert.equal(err(await signWithCode(db, LEO, leo, { name: "Léo Martin", accept: true, code: good }, at(140), deps([]))), STAFF_ERRORS.name)
    assert.match(err(await signWithCode(db, LEO, leo, { name: "Leo Petit", accept: true, code: bad }, at(141), deps([]))), /Il reste 4 essais/)
    for (let i = 0; i < 4; i++) await signWithCode(db, LEO, leo, { name: "Leo Petit", accept: true, code: bad }, at(142 + i), deps([]))
    assert.equal(err(await signWithCode(db, LEO, leo, { name: "Leo Petit", accept: true, code: good }, at(150), deps([]))), OTP_ERRORS.tooMany)
    const last = await db.contractSignatureOtp.findFirstOrThrow({ where: { signatureId: leo }, orderBy: { createdAt: "desc" } })
    assert.equal(last.attempts, 5)
    assert.equal((await db.employeeContractSignature.findUniqueOrThrow({ where: { id: leo } })).status, "PENDING")
  })
  it("code expiré (10 minutes) refusé", async () => {
    const sent: Sent[] = []
    ok(await requestSignatureCode(db, LEO, leo, at(200), deps(sent)))
    assert.equal(err(await signWithCode(db, LEO, leo, { name: "Léo Petit", accept: true, code: codeOf(sent[0]) }, at(200 + 601), deps([]))), OTP_ERRORS.expired)
  })
  it("bon code + nom : signé EMAIL_OTP, adresse et heure de vérification gardées ; code inutilisable ensuite", async () => {
    const sent: Sent[] = []
    ok(await requestSignatureCode(db, LEO, leo, at(900), deps(sent)))
    const code = codeOf(sent[0])
    ok(await signWithCode(db, LEO, leo, { name: "leo petit", accept: true, code: code.slice(0, 3) + " " + code.slice(3) }, at(960), deps([])))
    const s = await db.employeeContractSignature.findUniqueOrThrow({ where: { id: leo } })
    assert.equal(s.status, "SIGNED")
    assert.equal(s.signMethod, "EMAIL_OTP")
    assert.equal(s.signerEmail, "l@x.test")
    assert.equal(s.otpVerifiedAt?.toISOString(), at(960).toISOString())
    assert.equal(err(await signWithCode(db, LEO, leo, { name: "Léo Petit", accept: true, code }, at(970), deps([]))), OTP_ERRORS.noCode)
  })
  it("sans adresse e-mail : nom retapé seul, méthode NAME_ONLY", async () => {
    assert.equal(err(await requestSignatureCode(db, NOMAIL, nomail, T0, deps([]))), OTP_ERRORS.noEmail)
    ok(await signWithCode(db, NOMAIL, nomail, { name: "Noé Sans", accept: true, code: "" }, T0, deps([])))
    const s = await db.employeeContractSignature.findUniqueOrThrow({ where: { id: nomail } })
    assert.equal(s.signMethod, "NAME_ONLY")
    assert.equal(s.signerEmail, null)
  })
})

describe("contreseing de l'employeur", () => {
  it("refusé : salarié non administrateur, administrateur d'une autre société, case non cochée, nom faux", async () => {
    assert.equal(err(await countersign(db, { companyId: "coA", userId: "uI" }, leo, { name: "Inès Roy", confirm: true }, at(1000))), COUNTERSIGN_ERRORS.role)
    assert.equal(err(await countersign(db, ADMIN_B, leo, { name: "Bob Durand", confirm: true }, at(1000))), COUNTERSIGN_ERRORS.request)
    assert.equal(err(await countersign(db, ADMIN, leo, { name: "Ana Martin", confirm: false }, at(1000))), COUNTERSIGN_ERRORS.confirm)
    assert.equal(err(await countersign(db, ADMIN, leo, { name: "Zoé Blanc", confirm: true }, at(1000))), COUNTERSIGN_ERRORS.name)
  })
  it("refusé sur son propre contrat", async () => {
    ok(await signWithCode(db, ANA, ana, { name: "Ana Martin", accept: true, code: "" }, T0, { enabled: false, pepper: "" }))
    assert.equal(err(await countersign(db, ADMIN, ana, { name: "Ana Martin", confirm: true }, at(1000))), COUNTERSIGN_ERRORS.self)
  })
  it("remise impossible avant le contreseing", async () => {
    assert.equal(err(await deliverSignedContract(db, ADMIN, leo, at(1000), deps([]))), DELIVERY_ERRORS.notBoth)
  })
  it("accepté pour un administrateur de la société, une seule fois ; PDF avec les deux signatures", async () => {
    ok(await countersign(db, ADMIN, leo, { name: "ana  MARTIN", confirm: true }, at(1100)))
    assert.equal(err(await countersign(db, ADMIN2, leo, { name: "Zoé Blanc", confirm: true }, at(1200))), COUNTERSIGN_ERRORS.already)
    const s = await db.employeeContractSignature.findUniqueOrThrow({ where: { id: leo } })
    assert.equal(s.employerSignerId, "uA")
    assert.equal(s.employerSignerName, "ana MARTIN")
    assert.equal(s.employerSignedAt?.toISOString(), at(1100).toISOString())
    const doc = await svc.getSignedDocument(db, { companyId: "coA" }, leo)
    assert.ok(doc)
    assert.equal(doc.signMethod, "EMAIL_OTP")
    assert.equal(doc.employerSignerName, "ana MARTIN")
  })
})

describe("remise au salarié", () => {
  it("échec du prestataire : rien n'est enregistré", async () => {
    assert.equal(err(await deliverSignedContract(db, ADMIN, leo, at(1300), deps([], { send: async () => { throw new Error("x") } }))), DELIVERY_ERRORS.failed)
    assert.equal((await db.employeeContractSignature.findUniqueOrThrow({ where: { id: leo } })).deliveredAt, null)
  })
  it("autre société : introuvable", async () => {
    assert.equal(err(await deliverSignedContract(db, ADMIN_B, leo, at(1300), deps([]))), COUNTERSIGN_ERRORS.request)
  })
  it("envoyé au salarié avec le lien du PDF ; date de remise enregistrée (la première)", async () => {
    const sent: Sent[] = []
    assert.equal(ok(await deliverSignedContract(db, ADMIN, leo, at(1400), deps(sent))).deliveredAt.toISOString(), at(1400).toISOString())
    assert.equal(sent[0].to, "l@x.test")
    assert.match(sent[0].text, new RegExp(`https://app\\.test/api/pdf/contrat-signe/${leo}`))
    ok(await deliverSignedContract(db, ADMIN, leo, at(1500), deps(sent)))
    assert.equal((await db.employeeContractSignature.findUniqueOrThrow({ where: { id: leo } })).deliveredAt?.toISOString(), at(1400).toISOString())
  })
})

describe("suppression d'un contrat jamais signé", () => {
  it("ses codes de signature partent avec ses demandes", async () => {
    await db.$executeRawUnsafe(`INSERT INTO employee_contracts(id,"companyId","employeeId",type,"startDate","weeklyMinutes","createdById","updatedAt") VALUES ('cT','coA','eI','CDD','2027-06-01',1820,'uA',now())`)
    const t = ok(await svc.requestSignature(db, ADMIN, "cT", { kind: "CONTRACT", title: "", body: "" }, T0)).id
    ok(await requestSignatureCode(db, INES, t, T0, deps([])))
    assert.equal(await db.contractSignatureOtp.count({ where: { signatureId: t } }), 1)
    assert.equal(await db.$transaction((tx) => svc.releaseContractSignatures(tx, "coA", "cT")), null)
    assert.equal(await db.contractSignatureOtp.count({ where: { signatureId: t } }), 0)
    assert.equal(await db.employeeContractSignature.count({ where: { id: t } }), 0)
  })
})
