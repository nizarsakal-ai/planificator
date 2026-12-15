/**
 * Génère les tickets FICTIFS de la recette (enseignes, adresses et montants inventés) en JPEG.
 *   node tests/vehicules/v3/recette/generate-tickets.cjs
 * Les images produites sont versionnées dans ./tickets ; la vérité attendue est dans ./tickets/expected.json.
 */
const { chromium } = require("playwright")
const fs = require("node:fs")
const path = require("node:path")

const OUT = path.join(__dirname, "tickets")
const line = (l, r = "") => `<div class="row"><span>${l}</span><span>${r}</span></div>`
const ticket = (body) => `<!doctype html><html><head><meta charset="utf-8"><style>
  body{margin:0;background:#d9d4c7;display:flex;justify-content:center;padding:30px}
  .t{width:300px;background:#fbfaf6;padding:22px 20px;font:15px/1.45 "DejaVu Sans Mono",monospace;color:#161616;box-shadow:0 2px 6px #0003}
  .c{text-align:center}.b{font-weight:bold}.row{display:flex;justify-content:space-between}.sep{border-top:1px dashed #555;margin:8px 0}
</style></head><body><div class="t">${body}</div></body></html>`

const CASES = [
  {
    id: "t1-gazole-net",
    expected: { fuel: true, amount: "95.50", litres: "52.30", day: "2026-11-05", mileage: 123456, refund: false },
    html: ticket(`<div class="c b">STATION RELAIS DU MIDI</div><div class="c">12 AVENUE DES PINS</div><div class="c">11000 CARCASSONNE</div>
      <div class="c">SIRET 000 000 000 00000</div><div class="sep"></div>
      ${line("05/11/2026", "08:42")}${line("POMPE", "04")}<div class="sep"></div>
      ${line("GAZOLE B7")}${line("52,30 L x 1,826 EUR/L")}${line("MONTANT TTC", "95,50 EUR")}${line("TVA 20,00%", "15,92 EUR")}${line("MONTANT HT", "79,58 EUR")}
      <div class="sep"></div>${line("KILOMETRAGE", "123456")}${line("PAIEMENT CB", "95,50 EUR")}<div class="c">MERCI DE VOTRE VISITE</div>`),
  },
  {
    id: "t2-gazole-photo-de-travers",
    photo: true,
    expected: { fuel: true, amount: "78.40", litres: "42.85", day: "2026-11-06", mileage: null, refund: false },
    html: ticket(`<div class="c b">AIRE DES CORBIERES</div><div class="c">11200 LEZIGNAN</div><div class="sep"></div>
      ${line("06/11/2026", "17:15")}<div class="sep"></div>
      ${line("GAZOLE")}${line("42,85 L x 1,830 EUR/L")}${line("TOTAL TTC", "78,40 EUR")}${line("DONT TVA 20%", "13,07 EUR")}
      <div class="sep"></div>${line("CB SANS CONTACT", "78,40 EUR")}`),
  },
  {
    id: "t3-sp95-e10",
    expected: { fuel: true, amount: "54.90", litres: "30.00", day: "2026-11-07", mileage: null, refund: false },
    html: ticket(`<div class="c b">STATION DES TROIS PONTS</div><div class="c">09700 SAVERDUN</div><div class="sep"></div>
      ${line("07/11/2026", "12:03")}<div class="sep"></div>
      ${line("SP95-E10")}${line("30,00 L x 1,830 EUR/L")}${line("TOTAL TTC", "54,90 EUR")}${line("TVA 20%", "9,15 EUR")}`),
  },
  {
    id: "t4-non-carburant",
    expected: { fuel: false, amount: "12.40", litres: null, day: "2026-11-07", mileage: null, refund: false },
    html: ticket(`<div class="c b">EPICERIE DU PORT</div><div class="c">11100 NARBONNE</div><div class="sep"></div>
      ${line("07/11/2026", "12:30")}${line("EAU MINERALE x6", "3,90")}${line("SANDWICH", "5,50")}${line("CAFE", "3,00")}
      <div class="sep"></div>${line("TOTAL TTC", "12,40 EUR")}`),
  },
  {
    id: "t5-remboursement",
    expected: { fuel: true, amount: null, litres: null, day: "2026-11-08", mileage: null, refund: true },
    html: ticket(`<div class="c b">STATION RELAIS DU MIDI</div><div class="c">11000 CARCASSONNE</div><div class="sep"></div>
      ${line("08/11/2026", "09:10")}<div class="c b">AVOIR / REMBOURSEMENT</div>
      ${line("GAZOLE B7")}${line("-10,00 L x 1,826 EUR/L")}${line("MONTANT TTC", "-18,26 EUR")}`),
  },
]

;(async () => {
  const browser = await chromium.launch()
  const page = await browser.newPage({ viewport: { width: 420, height: 720 }, deviceScaleFactor: 2 })
  for (const c of CASES) {
    await page.setContent(c.html)
    const box = await page.locator(".t").boundingBox()
    if (c.photo) await page.addStyleTag({ content: ".t{transform:rotate(-3deg);filter:blur(0.6px) contrast(0.85) brightness(0.95)}" })
    const pad = c.photo ? 24 : 6
    await page.screenshot({ path: path.join(OUT, `${c.id}.jpg`), type: "jpeg", quality: c.photo ? 55 : 85,
      clip: { x: box.x - pad, y: box.y - pad, width: box.width + 2 * pad, height: box.height + 2 * pad } })
  }
  fs.writeFileSync(path.join(OUT, "expected.json"), JSON.stringify(Object.fromEntries(CASES.map((c) => [c.id, c.expected])), null, 2) + "\n")
  await browser.close()
  console.log(`${CASES.length} tickets fictifs écrits dans ${OUT}`)
})()
