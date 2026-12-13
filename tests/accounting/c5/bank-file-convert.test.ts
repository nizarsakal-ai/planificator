// Import de relevés « tous formats » : détection, conversion en CSV canonique, lecture des PDF (colonnes Débit/Crédit).
import assert from "node:assert/strict"
import { describe, it } from "node:test"
import { guessBankMapping, parseBankCsv, previewCsv } from "@/lib/accounting/c5/bank-import"
import { BankFileError, convertBankFile, detectBankFileKind, parseCamt, parseMt940, parseOfx, parseQif, summarizeStandardTable, tableToCsv } from "@/lib/accounting/c5/bank-file-convert"
import { getBankAiReader, groupPdfItems, parseStatementLines, parseStatementPayload, type PdfLine } from "@/lib/accounting/c5/bank-pdf"

const OFX = `OFXHEADER:100\nDATA:OFXSGML\n<OFX><BANKTRANLIST>\n<STMTTRN>\n<TRNTYPE>DEBIT\n<DTPOSTED>20260305120000\n<TRNAMT>-89.90\n<FITID>A1\n<NAME>PRLV EDF\n<MEMO>Facture mars\n</STMTTRN>\n<STMTTRN><TRNTYPE>CREDIT<DTPOSTED>20260306<TRNAMT>1200.00<FITID>A2<NAME>VIR CLIENT &amp; CIE</STMTTRN>\n</BANKTRANLIST></OFX>`
const line = (y: number, cells: [number, number, string][], page = 1): PdfLine => ({ page, y, h: 9, cells: cells.map(([x, right, text]) => ({ x, right, text })) })

async function importable(buf: Buffer) {
  const c = await convertBankFile(buf)
  const p = previewCsv(c.text)
  return { c, parsed: parseBankCsv("co", c.text, guessBankMapping(p.header)) }
}

describe("relevés bancaires — tous formats", () => {
  it("détection par contenu, jamais par extension", () => {
    assert.equal(detectBankFileKind(Buffer.from("%PDF-1.7 ...")), "pdf")
    assert.equal(detectBankFileKind(Buffer.from([0x50, 0x4b, 0x03, 0x04, 0, 0])), "xlsx")
    assert.equal(detectBankFileKind(Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0, 0])), "xls")
    assert.equal(detectBankFileKind(Buffer.from([0xff, 0xd8, 0xff, 0xe0])), "image")
    assert.equal(detectBankFileKind(Buffer.from(OFX)), "ofx")
    assert.equal(detectBankFileKind(Buffer.from("!Type:Bank\nD05/03/2026\nT-12,50\n^")), "qif")
    assert.equal(detectBankFileKind(Buffer.from(":20:REF\n:60F:C260301EUR100,00\n:61:2603050305D89,90NTRF\n")), "mt940")
    assert.equal(detectBankFileKind(Buffer.from('<?xml version="1.0"?><Document><BkToCstmrStmt></BkToCstmrStmt></Document>')), "camt")
    assert.equal(detectBankFileKind(Buffer.from("Date;Libellé;Montant\n05/03/2026;A;1")), "csv")
  })

  it("OFX : montants signés, identifiant bancaire FITID repris comme identité certaine", async () => {
    const t = parseOfx(OFX)
    assert.deepEqual(t.rows, [["05/03/2026", "PRLV EDF — Facture mars", "-89.90", "", "A1"], ["06/03/2026", "VIR CLIENT & CIE", "1200.00", "", "A2"]])
    const { c, parsed } = await importable(Buffer.from(OFX))
    assert.equal(c.kind, "ofx"); assert.match(c.sourceSha256 ?? "", /^[0-9a-f]{64}$/)
    assert.deepEqual(parsed.lines.map((l) => [l.amountCents, l.externalId]), [[BigInt(-8990), "A1"], [BigInt(120000), "A2"]])
    assert.deepEqual(parsed.invalid, [])
  })

  it("QIF, CAMT.053 et MT940", async () => {
    assert.deepEqual(parseQif("!Type:Bank\nD05/03/2026\nT-89,90\nPPRLV EDF\nN123\n^\nD3/6'26\nT1,200.00\nPVIR\n^\n").rows, [["05/03/2026", "PRLV EDF", "-89,90", "123"], ["06/03/2026", "VIR", "1,200.00", ""]])
    const camt = `<Document xmlns="urn:iso:std:iso:20022:tech:xsd:camt.053.001.02"><BkToCstmrStmt><Stmt><Ntry><Amt Ccy="EUR">89.90</Amt><CdtDbtInd>DBIT</CdtDbtInd><BookgDt><Dt>2026-03-05</Dt></BookgDt><AcctSvcrRef>R1</AcctSvcrRef><NtryDtls><TxDtls><RmtInf><Ustrd>PRLV EDF</Ustrd></RmtInf></TxDtls></NtryDtls></Ntry><Ntry><Amt Ccy="EUR">1200.00</Amt><CdtDbtInd>CRDT</CdtDbtInd><BookgDt><Dt>2026-03-06</Dt></BookgDt><AddtlNtryInf>VIR CLIENT</AddtlNtryInf></Ntry></Stmt></BkToCstmrStmt></Document>`
    assert.deepEqual(parseCamt(camt).rows, [["05/03/2026", "PRLV EDF", "-89.90", "R1"], ["06/03/2026", "VIR CLIENT", "1200.00", ""]])
    assert.deepEqual(parseMt940(":20:REF\n:60F:C260301EUR100,00\n:61:2603050305D89,90NTRFNONREF\n:86:PRLV EDF\nFACTURE MARS\n:61:260306C1200,NTRF\n:86:VIR CLIENT\n:62F:C260331EUR1210,10\n").rows, [["05/03/2026", "PRLV EDF FACTURE MARS", "-89,90", ""], ["06/03/2026", "VIR CLIENT", "1200,00", ""]])
    for (const buf of [Buffer.from(camt), Buffer.from(":20:REF\n:60F:C260301EUR100,00\n:61:2603050305D89,90NTRF\n:86:PRLV EDF\n")]) {
      const { parsed } = await importable(buf)
      assert.equal(parsed.lines[0].amountCents, BigInt(-8990)); assert.deepEqual(parsed.invalid, [])
    }
  })

  it("CSV natif transmis tel quel (empreinte historique), ISO-8859-1 décodé, tabulations converties", async () => {
    const csv = "Date;Libellé;Montant\n05/03/2026;A;-1,00"
    const c = await convertBankFile(Buffer.from(csv)); assert.equal(c.text, csv); assert.equal(c.sourceSha256, null)
    const latin = await convertBankFile(Buffer.from("Date;Libell\xe9;Montant\n05/03/2026;Pr\xe9l\xe8vement;-1,00", "latin1")); assert.match(latin.text, /Prélèvement/)
    const { parsed } = await importable(Buffer.from("Date\tLibellé\tMontant\n05/03/2026\tA ; B\t-12,50"))
    assert.equal(parsed.lines[0].amountCents, BigInt(-1250)); assert.equal(parsed.lines[0].label, "A ; B")
  })

  it("refus explicites : ancien .xls, fichier inconnu, PDF sans lecture automatique", async () => {
    await assert.rejects(convertBankFile(Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 1, 2, 3])), BankFileError)
    await assert.rejects(convertBankFile(Buffer.from("bonjour")), BankFileError)
    await assert.rejects(convertBankFile(Buffer.alloc(0)), BankFileError)
    assert.equal(getBankAiReader(), null) // jamais d'appel externe en test
  })

  it("PDF : fragments regroupés en cellules, colonnes Débit/Crédit, solde écarté, libellé multi-lignes, année déduite", () => {
    const cells = groupPdfItems([{ x: 300, y: 500, w: 5, h: 9, str: "1" }, { x: 307, y: 500, w: 30, h: 9, str: "234,56" }, { x: 40, y: 500.5, w: 25, h: 9, str: "05/03" }, { x: 90, y: 500, w: 20, h: 9, str: "VIR" }, { x: 112.5, y: 500, w: 30, h: 9, str: "SEPA" }], 1)
    assert.deepEqual(cells[0].cells.map((c) => c.text), ["05/03", "VIR SEPA", "1 234,56"])
    const t = parseStatementLines([
      line(700, [[40, 200, "Relevé du 01/03/2026 au 31/03/2026"]]),
      line(650, [[40, 60, "Date"], [90, 130, "Libellé"], [250, 270, "Valeur"], [330, 360, "Débit"], [420, 455, "Crédit"]]),
      line(630, [[90, 200, "SOLDE PRECEDENT AU 28/02/2026"], [420, 460, "1 000,00"]]),
      line(610, [[40, 62, "05/03"], [90, 160, "PRLV SEPA EDF"], [250, 272, "05/03"], [325, 362, "89,90"]]),
      line(599, [[90, 180, "REF FACTURE 4521"]]),
      line(580, [[40, 62, "06/03"], [90, 190, "VIR CLIENT A FAC-2026-0001"], [250, 272, "06/03"], [410, 458, "1 200,00"]]),
      line(560, [[40, 62, "31/03"], [90, 150, "TOTAL DES MOUVEMENTS"], [325, 362, "89,90"], [410, 458, "1 200,00"]]),
      line(540, [[90, 200, "NOUVEAU SOLDE AU 31/03/2026"], [410, 458, "2 110,10"]]),
    ])
    assert.deepEqual(t?.rows, [["05/03/2026", "PRLV SEPA EDF REF FACTURE 4521", "-89.90", ""], ["06/03/2026", "VIR CLIENT A FAC-2026-0001", "1200.00", ""]])
    const s = summarizeStandardTable(t!.rows); assert.deepEqual([s.count, s.debitCents, s.creditCents], [2, BigInt(8990), BigInt(120000)])
    const parsed = parseBankCsv("co", tableToCsv(t!), guessBankMapping(t!.header)); assert.equal(parsed.lines.length, 2); assert.deepEqual(parsed.invalid, [])
  })

  it("PDF : relevé de décembre lu en janvier, colonne Solde ignorée, montant signé, pas de tableau ⇒ null", () => {
    const t = parseStatementLines([
      line(700, [[40, 200, "Période du 15/12/2025 au 14/01/2026"]]),
      line(650, [[40, 60, "Date"], [90, 130, "Opération"], [330, 370, "Montant"], [430, 460, "Solde"]]),
      line(630, [[40, 62, "20/12"], [90, 160, "CB CARREFOUR"], [335, 368, "45,00-"], [425, 462, "955,00"]]),
      line(610, [[40, 62, "05/01"], [90, 160, "VIR SALAIRE"], [330, 368, "+2 000,00"], [420, 462, "2 955,00"]]),
    ])
    assert.deepEqual(t?.rows, [["20/12/2025", "CB CARREFOUR", "-45.00", ""], ["05/01/2026", "VIR SALAIRE", "2000.00", ""]])
    assert.equal(parseStatementLines([line(700, [[40, 200, "Bonjour"]]), line(680, [[40, 62, "05/03"], [90, 160, "X"], [330, 368, "1,00"]])]), null)
  })

  it("PDF : mise en page néobanque (montants « - 70.80 EUR », encadré de soldes avant le tableau, libellé sur deux lignes)", () => {
    const t = parseStatementLines([
      line(702, [[70, 203, "Du 01/12/2025 au 31/12/2025"]]),
      line(654, [[70, 137, "SOCIETE EXEMPLE"], [321, 384, "Solde au 01/12"], [473, 527, "+ 86.36 EUR"]]),
      line(612, [[321, 350, "Sorties"], [474, 527, "- 80.40 EUR"]]),
      line(585, [[321, 384, "Solde au 31/12"], [479, 527, "+ 5.96 EUR"]]),
      line(524, [[70, 132, "Date de valeur"], [148, 204, "Transactions"], [441, 463, "Débit"], [516, 542, "Crédit"]]),
      line(503, [[70, 90, "01/12"], [148, 171, "Banque"], [417, 464, "- 70.80 EUR"]]),
      line(491, [[148, 254, "Abonnement / Frais additionnels"]]),
      line(473, [[70, 90, "02/12"], [148, 190, "Client A"], [480, 542, "+ 1,250.00 EUR"]]),
      line(411, [[70, 527, "Toutes les cartes de votre compte sont compatibles."]]),
    ])
    assert.deepEqual(t?.rows, [["01/12/2025", "Banque Abonnement / Frais additionnels", "-70.80", ""], ["02/12/2025", "Client A", "1250.00", ""]])
  })

  it("lecture par reconnaissance : opérations mal formées écartées, jamais corrigées", () => {
    const t = parseStatementPayload('```json\n{"operations":[["2026-03-05","PRLV  EDF",-89.9,null],["05/03/2026","date invalide",1,null],["2026-03-06","VIR",1200,"R1"],["2026-03-07","nul",0,null],["2026-03-08","texte","12",null]]}\n```')
    assert.deepEqual(t.rows, [["05/03/2026", "PRLV EDF", "-89.90", ""], ["06/03/2026", "VIR", "1200.00", "R1"]])
    assert.throws(() => parseStatementPayload("désolé"))
  })
})
