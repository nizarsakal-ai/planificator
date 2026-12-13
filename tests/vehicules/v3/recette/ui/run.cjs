/**
 * Recette R5 — écran chauffeur sur téléphone simulé (iPhone 13), API simulée, tickets FICTIFS comme photos.
 *   node tests/vehicules/v3/recette/ui/run.cjs [dossier-rapport]
 * Construit le composant réel (esbuild + Tailwind du projet) dans un dossier temporaire ; aucun serveur, aucune base.
 */
const { chromium, devices } = require("playwright")
const { execFileSync } = require("node:child_process")
const fs = require("node:fs"), os = require("node:os"), path = require("node:path")
const assert = require("node:assert/strict")

const root = path.resolve(__dirname, "../../../../..")
const out = fs.mkdtempSync(path.join(os.tmpdir(), "recette-ticket-ui-"))
const report = process.argv[2] || null
const esbuild = require(path.join(root, "node_modules/esbuild"))
esbuild.buildSync({ entryPoints: [path.join(__dirname, "entry.tsx")], bundle: true, outfile: path.join(out, "app.js"), format: "iife", jsx: "automatic",
  tsconfig: path.join(root, "tsconfig.json"), absWorkingDir: root, nodePaths: [path.join(root, "node_modules")],
  define: { "process.env.NODE_ENV": '"development"', "process.env": "{}" }, logLevel: "warning" })
execFileSync(path.join(root, "node_modules/.bin/tailwindcss"), ["-i", "src/app/globals.css", "-o", path.join(out, "app.css"), "--content", "./src/**/*.{ts,tsx}"], { cwd: root, stdio: "ignore" })
const ticket = (id) => fs.readFileSync(path.join(__dirname, "..", "tickets", `${id}.jpg`))

async function scenario(browser, name, { recognitionEnabled, recognize, failFirstSubmit = false }, steps) {
  const ctx = await browser.newContext({ ...devices["iPhone 13"], ignoreHTTPSErrors: true })
  const page = await ctx.newPage()
  const seen = { recognize: 0, submits: [], keys: [], errors: [] }
  page.on("pageerror", (e) => seen.errors.push(String(e)))
  await page.route("https://recette.local/**", async (route) => {
    const u = new URL(route.request().url())
    if (u.pathname === "/") return route.fulfill({ contentType: "text/html", body: '<!doctype html><html lang="fr"><head><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/app.css"></head><body><div id="root"></div><script src="/app.js"></script></body></html>' })
    if (u.pathname === "/api/me/trucks") return route.fulfill({ contentType: "application/json", body: JSON.stringify({ trucks: [{ id: "t1", matricule: "AA-001-AA", marque: "Fictive", modele: null }], recognitionEnabled }) })
    if (u.pathname === "/api/me/fuel-ticket/recognize") { seen.recognize++; const [status, body] = recognize(); return route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) }) }
    if (u.pathname === "/api/me/fuel-ticket") {
      const h = route.request().headers(); seen.keys.push(h["idempotency-key"])
      const raw = route.request().postDataBuffer().toString("latin1"); const m = raw.match(/name="payload"\r\n\r\n([^\r]+)/)
      seen.submits.push(m && JSON.parse(m[1]))
      if (failFirstSubmit && seen.submits.length === 1) return route.abort("connectionreset")
      return route.fulfill({ status: 201, contentType: "application/json", body: JSON.stringify({ outcome: "CREATED", expenseId: "e1", replayed: false }) })
    }
    return route.fulfill({ path: path.join(out, u.pathname.slice(1)) })
  })
  await page.goto("https://recette.local/")
  await page.getByText("Photo du ticket").waitFor()
  try { await steps(page, seen) } finally {
    if (report) await page.screenshot({ path: path.join(report, `r5-${name}.png`), fullPage: true })
    await ctx.close()
  }
  assert.deepEqual(seen.errors, [], `${name} : erreurs JavaScript`)
  return seen
}

const photo = async (page, id) => page.locator('input[type=file]').setInputFiles({ name: `${id}.jpg`, mimeType: "image/jpeg", buffer: ticket(id) })
const field = (page, label) => page.getByLabel(label, { exact: false }).first()

;(async () => {
  const browser = await chromium.launch()
  const results = []
  const run = async (name, opts, steps) => { try { const s = await scenario(browser, name, opts, steps); results.push({ name, ok: true, submits: s.submits.length, recognize: s.recognize }) } catch (e) { results.push({ name, ok: false, error: String(e.message || e).split("\n").slice(0, 3).join(" | ") }) } }

  await run("lecture-desactivee", { recognitionEnabled: false, recognize: () => [500, {}] }, async (page, seen) => {
    await photo(page, "t1-gazole-net")
    await field(page, "Montant").waitFor()
    assert.equal(seen.recognize, 0, "aucune demande de lecture")
    assert.equal(await field(page, "Montant").inputValue(), "")
    await field(page, "Montant").fill("95,50"); await field(page, "Litres").fill("52,30")
    await page.getByRole("button", { name: "Envoyer le ticket" }).click()
    await page.getByText(/Ticket enregistré/).waitFor()
    assert.deepEqual([seen.submits[0].amount, seen.submits[0].litres, seen.submits[0].kind], ["95,50", "52,30", "FUEL"])
  })

  await run("lecture-en-panne", { recognitionEnabled: true, recognize: () => [503, { code: "RECOGNITION_UNAVAILABLE" }] }, async (page, seen) => {
    await photo(page, "t2-gazole-photo-de-travers")
    await page.getByText(/indisponible|saisissez/i).first().waitFor()
    assert.equal(seen.recognize, 1)
    assert.equal(await field(page, "Montant").inputValue(), "")
    await field(page, "Montant").fill("78,40"); await field(page, "Litres").fill("42,85")
    await page.getByRole("button", { name: "Envoyer le ticket" }).click()
    await page.getByText(/Ticket enregistré/).waitFor()
    assert.equal(seen.submits[0].amount, "78,40")
  })

  // Valeurs réellement lues par le moteur sur t3 (recette R1), corrigées par le chauffeur avant envoi.
  await run("lecture-puis-correction", { recognitionEnabled: true, recognize: () => [200, { readable: true, fuel: true, refund: false, amount: { value: "54,90", sure: true }, litres: { value: "30,00", sure: false }, day: { value: "2026-11-07", sure: false }, station: { value: "STATION DES TROIS PONTS", sure: false }, mileage: null }] }, async (page, seen) => {
    await photo(page, "t3-sp95-e10")
    await page.getByText(/Lu automatiquement/).waitFor()
    assert.deepEqual([await field(page, "Montant").inputValue(), await field(page, "Litres").inputValue(), await field(page, "Date").inputValue()], ["54,90", "30,00", "2026-11-07"])
    await field(page, "Litres").fill("30,05")
    await page.getByRole("button", { name: "Envoyer le ticket" }).click()
    await page.getByText(/Ticket enregistré/).waitFor()
    assert.deepEqual([seen.submits[0].amount, seen.submits[0].litres, seen.submits[0].day], ["54,90", "30,05", "2026-11-07"])
  })

  // Avec le correctif date (session péage/affectation) : date lue hors des 62 derniers jours ignorée, date du jour proposée.
  await run("date-lue-hors-fenetre", { recognitionEnabled: true, recognize: () => [200, { readable: true, fuel: true, refund: false, amount: { value: "54,90", sure: true }, litres: { value: "30,00", sure: false }, day: { value: "2020-11-07", sure: false }, station: null, mileage: null }] }, async (page, seen) => {
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(new Date())
    await photo(page, "t3-sp95-e10")
    await page.getByText(/07\/11\/2020\) ignorée/).waitFor()
    assert.equal(await field(page, "Date").inputValue(), today, "date du jour proposée")
    await page.getByRole("button", { name: "Envoyer le ticket" }).click()
    await page.getByText(/Ticket enregistré/).waitFor()
    assert.equal(seen.submits[0].day, today)
  })

  await run("coupure-reseau-puis-renvoi", { recognitionEnabled: false, recognize: () => [500, {}], failFirstSubmit: true }, async (page, seen) => {
    await photo(page, "t1-gazole-net")
    await field(page, "Montant").fill("95,50")
    await page.getByRole("button", { name: "Envoyer le ticket" }).click()
    await page.getByText(/réessayez/i).first().waitFor()
    await page.getByRole("button", { name: "Envoyer le ticket" }).click()
    await page.getByText(/Ticket enregistré/).waitFor()
    assert.equal(seen.keys.length, 2)
    assert.equal(seen.keys[0], seen.keys[1], "même clé d'envoi : jamais deux enregistrements")
  })

  await browser.close()
  fs.rmSync(out, { recursive: true, force: true })
  for (const r of results) console.log(`${r.ok ? "✔" : "✘"} ${r.name}${r.ok ? "" : ` — ${r.error}`}`)
  if (report) fs.writeFileSync(path.join(report, "r5-ecran.json"), JSON.stringify(results, null, 2))
  const failed = results.filter((r) => !r.ok).length
  console.log(`${results.length - failed}/${results.length} scénarios d'écran réussis`)
  process.exit(failed ? 1 : 0)
})()
