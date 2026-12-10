/**
 * Heures RH, lot 27 — attestations et documents à signer (remise de matériel, règlement intérieur, consignes de
 * sécurité, charte informatique, texte libre), en plus du contrat et des avenants. Tests purs (saisie, modèles, état)
 * et de câblage (service, carte de la fiche, « Mon contrat », PDF, migration).
 */
import assert from "node:assert/strict"
import { readFileSync, readdirSync } from "node:fs"
import { describe, it } from "node:test"
import { ATTESTATION_TEMPLATES, CONTRACT_KINDS, SIGNATURE_KINDS, SIGNATURE_KIND_LABEL, STAFF_ERRORS, fillAttestation, isContractKind, planSignatureRequest, signatureState } from "@/lib/hr-hours/staff.core"

const read = (p: string) => readFileSync(p, "utf8")
const vars = { employee: "Oda Berg", jobTitle: "Cariste", company: "Société test", date: "10 décembre 2026" }

describe("saisie", () => {
  it("trois natures ; le contrat et l'avenant engagent les termes, pas l'attestation", () => {
    assert.deepEqual([...SIGNATURE_KINDS], ["CONTRACT", "AMENDMENT", "ATTESTATION"])
    assert.deepEqual([...CONTRACT_KINDS], ["CONTRACT", "AMENDMENT"])
    assert.equal(SIGNATURE_KIND_LABEL.ATTESTATION, "Attestation ou document à signer")
    assert.ok(isContractKind("CONTRACT") && isContractKind("AMENDMENT") && !isContractKind("ATTESTATION"))
  })
  it("une attestation sans texte est refusée ; avec texte, titre par défaut", () => {
    assert.deepEqual(planSignatureRequest({ kind: "ATTESTATION", title: "", body: "  \n " }), { ok: false, error: STAFF_ERRORS.attestationBody })
    assert.deepEqual(planSignatureRequest({ kind: "ATTESTATION", title: "", body: "Je reconnais…" }), { ok: true, value: { kind: "ATTESTATION", title: "Attestation ou document à signer", body: "Je reconnais…" } })
    assert.deepEqual(planSignatureRequest({ kind: "CONTRACT", title: "", body: "" }), { ok: true, value: { kind: "CONTRACT", title: "Contrat de travail", body: "" } })
    assert.deepEqual(planSignatureRequest({ kind: "AUTRE", title: "", body: "x" }), { ok: false, error: STAFF_ERRORS.kind })
  })
})

describe("modèles", () => {
  it("cinq modèles, dont le texte libre vide ; clés uniques", () => {
    assert.deepEqual(ATTESTATION_TEMPLATES.map((t) => t.key), ["materiel", "reglement", "securite", "informatique", "libre"])
    const libre = ATTESTATION_TEMPLATES.at(-1)!
    assert.equal(libre.text, "")
    for (const t of ATTESTATION_TEMPLATES.slice(0, -1)) {
      assert.ok(t.title.length > 0 && t.title.length <= 120, t.key)
      assert.match(t.text, /\{salarié\}/, t.key)
      assert.match(t.text, /\{entreprise\}/, t.key)
    }
  })
  it("les variables sont remplacées par la fiche ; poste absent = « salarié(e) » ; rien d'autre ne bouge", () => {
    const filled = fillAttestation(ATTESTATION_TEMPLATES[0].text, vars)
    assert.match(filled, /^Je soussigné\(e\) Oda Berg, Cariste, reconnais avoir reçu de Société test, le 10 décembre 2026, le matériel suivant :\n- \[matériel, marque, numéro de série\]/)
    assert.doesNotMatch(filled, /\{[a-zé]+\}/)
    assert.equal(fillAttestation("{salarié}, {poste}", { ...vars, jobTitle: "" }), "Oda Berg, salarié(e)")
    assert.equal(fillAttestation("{inconnu} {date}", vars), "{inconnu} 10 décembre 2026")
  })
  it("chaque modèle rempli tient dans la limite et ne garde que les crochets à compléter", () => {
    for (const t of ATTESTATION_TEMPLATES) assert.ok(planSignatureRequest({ kind: "ATTESTATION", title: t.title, body: fillAttestation(t.text, vars) || "x" }).ok, t.key)
  })
})

describe("état", () => {
  it("une attestation signée reste signée quand le contrat change ; un contrat signé devient « à refaire »", () => {
    assert.equal(signatureState({ status: "SIGNED", terms: "", kind: "ATTESTATION" }, "CDI · 39 h"), "SIGNED")
    assert.equal(signatureState({ status: "SIGNED", terms: "CDI · 35 h", kind: "CONTRACT" }, "CDI · 39 h"), "OUTDATED")
    assert.equal(signatureState({ status: "SIGNED", terms: "CDI · 35 h" }, "CDI · 39 h"), "OUTDATED") // appel sans nature : comme avant
  })
})

describe("câblage", () => {
  it("service : termes vides pour une attestation ; une demande en attente par groupe ; signature sans contrôle des termes", () => {
    const svc = read("src/lib/hr-hours/staff.service.ts")
    assert.match(svc, /const terms = attestation \? "" : contractTerms\(contract\)/)
    assert.match(svc, /const group = attestation \? \("ATTESTATION" as const\) : \{ in: \["CONTRACT" as const, "AMENDMENT" as const\] \}/)
    assert.match(svc, /fail\(attestation \? STAFF_ERRORS\.pendingAttestation : STAFF_ERRORS\.pending\)/)
    assert.match(svc, /if \(isContractKind\(s\.kind\) && contractTerms\(contract\) !== s\.terms\) fail\(STAFF_ERRORS\.changed\)/)
    assert.match(svc, /status: \{ not: "WITHDRAWN" \}, kind: \{ in: \["CONTRACT", "AMENDMENT"\] \}/)
  })
  it("fiche : formulaire d'attestation avec modèles, nature fixée côté formulaire, revérifiée par le serveur", () => {
    const card = read("src/components/hr-hours/EmployeeContractCard.tsx")
    assert.match(card, /<AttestationRequestForm contractId=\{contractId\} vars=\{vars\} today=\{today\} maxDue=\{maxDue\} \/>/)
    assert.match(card, /CONTRACT_KINDS\.map/)
    assert.match(card, /active && !pendingAttestation/)
    const form = read("src/components/hr-hours/AttestationRequestForm.tsx")
    assert.match(form, /^"use client"/)
    assert.match(form, /<input type="hidden" name="kind" value="ATTESTATION" \/>/)
    assert.match(form, /action=\{requestSignatureAction\}/)
    assert.match(form, /fillAttestation\(t\.text, vars\)/)
  })
  it("« Mon contrat » et PDF : pas de termes de contrat pour une attestation", () => {
    const page = read("src/app/(dashboard)/mon-contrat/page.tsx")
    assert.match(page, /const changed = isContractKind\(s\.kind\) && termsOf\.get\(s\.contractId\) !== s\.terms/)
    assert.match(page, /\{s\.terms && <p/)
    assert.match(read("src/lib/hr-hours/signed-document-pdf.tsx"), /\{d\.terms !== "" && <Text style=\{S\.h2\}>Termes du contrat<\/Text>\}/)
  })
  it("migration : une valeur ajoutée à l'énumération, une demande en attente par groupe, rien d'autre", () => {
    const dirs = readdirSync("prisma/migrations").filter((d) => /^\d{14}_/.test(d)).sort()
    const own = "20261225090000_hr_signature_attestation"
    assert.ok(dirs.includes(own))
    const sql = read(`prisma/migrations/${own}/migration.sql`).split("\n").filter((l) => !l.trim().startsWith("--") && l.trim()).join("\n")
    assert.equal(sql, [
      `ALTER TYPE "ContractSignatureKind" ADD VALUE IF NOT EXISTS 'ATTESTATION';`,
      `DROP INDEX "employee_contract_signatures_one_pending";`,
      `CREATE UNIQUE INDEX "employee_contract_signatures_one_pending" ON "employee_contract_signatures"("contractId") WHERE "status" = 'PENDING' AND "kind" IN ('CONTRACT', 'AMENDMENT');`,
      `CREATE UNIQUE INDEX "employee_contract_signatures_one_pending_attestation" ON "employee_contract_signatures"("contractId") WHERE "status" = 'PENDING' AND "kind" NOT IN ('CONTRACT', 'AMENDMENT');`,
    ].join("\n"))
    // La nouvelle valeur n'est utilisée dans aucun index (PostgreSQL le refuse dans la transaction qui la crée).
    assert.doesNotMatch(sql.split("\n").slice(1).join("\n"), /'ATTESTATION'/)
    assert.match(read("prisma/schema.prisma"), /enum ContractSignatureKind \{\n  CONTRACT\n  AMENDMENT\n  ATTESTATION/)
  })
})
