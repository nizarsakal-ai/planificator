/**
 * Heures RH, lot 14 : distance entre un badgeage par téléphone et le chantier choisi à l'arrivée. Signalement seul :
 * rien n'est refusé, la validation des présences ne change pas. Sans base.
 */
import assert from "node:assert/strict"
import { readFileSync, readdirSync } from "node:fs"
import { describe, it } from "node:test"
import { WORKSITE_ZONE_METERS, distanceMeters, fmtDistance, punchDistance } from "@/lib/hr-hours/attendance.core"

const read = (f: string) => readFileSync(f, "utf8")
const code = (src: string) => src.replace(/\/\*[\s\S]*?\*\//g, "").split("\n").filter((l) => !/^\s*\/\//.test(l)).join("\n")
const PARIS = { lat: 48.8566, lng: 2.3522 }, LYON = { lat: 45.764, lng: 4.8357 }

describe("distance", () => {
  it("haversine : nulle sur place, symétrique, juste à 1 % près sur une distance connue", () => {
    assert.equal(distanceMeters(PARIS, PARIS), 0)
    assert.equal(distanceMeters(PARIS, LYON), distanceMeters(LYON, PARIS))
    const d = distanceMeters(PARIS, LYON)
    assert.ok(d > 388_000 && d < 396_000, String(d))   // environ 392 km à vol d'oiseau
    const north = distanceMeters(PARIS, { lat: PARIS.lat + 0.001, lng: PARIS.lng })
    assert.ok(north > 109 && north < 113, String(north))   // un millième de degré de latitude ≈ 111 m
  })
  it("zone : dedans jusqu'au seuil compris, dehors au-delà", () => {
    const site = { latitude: PARIS.lat, longitude: PARIS.lng }
    assert.deepEqual(punchDistance(PARIS, site), { meters: 0, inZone: true })
    const near = punchDistance({ lat: PARIS.lat + 0.002, lng: PARIS.lng }, site)
    assert.ok(near && near.meters > 200 && near.meters <= WORKSITE_ZONE_METERS && near.inZone)
    const far = punchDistance({ lat: PARIS.lat + 0.004, lng: PARIS.lng }, site)
    assert.ok(far && far.meters > WORKSITE_ZONE_METERS && !far.inZone)
    assert.equal(WORKSITE_ZONE_METERS, 300)
  })
  it("position manquante ou invalide d'un côté ou de l'autre : pas de distance, jamais un faux signalement", () => {
    const site = { latitude: PARIS.lat, longitude: PARIS.lng }
    assert.equal(punchDistance({ lat: null, lng: null }, site), null)
    assert.equal(punchDistance({ lat: 48.8, lng: null }, site), null)
    assert.equal(punchDistance({ lat: 91, lng: 2 }, site), null)
    assert.equal(punchDistance(PARIS, null), null)
    assert.equal(punchDistance(PARIS, { latitude: null, longitude: 2.35 }), null)
    assert.equal(punchDistance(PARIS, { latitude: 48.8, longitude: 181 }), null)
  })
  it("affichage arrondi : dizaines de mètres, puis kilomètres", () => {
    assert.deepEqual([0, 4, 84, 296, 999, 1000, 1249, 2449, 9949, 10400, 392000].map(fmtDistance), ["10 m", "10 m", "80 m", "300 m", "1000 m", "1 km", "1,2 km", "2,4 km", "9,9 km", "10 km", "392 km"])
  })
})

describe("câblage", () => {
  const svc = code(read("src/lib/hr-hours/attendance.service.ts"))
  it("lecture : chantier du résumé du jour, borné par la société ; distance pour le téléphone seulement", () => {
    assert.match(svc, /db\.timeclock\.findMany\(\{ where: \{ companyId, \.\.\.one, date: day, worksiteId: \{ not: null \} \}, take: 5000, select: \{ employeeId: true, worksite: \{ select: \{ companyId: true, name: true, latitude: true, longitude: true \} \} \} \}\)/)
    assert.match(svc, /summaries\.filter\(\(s\) => s\.worksite\?\.companyId === companyId\)/)
    assert.match(svc, /distance: p\.source === "PHONE" \? punchDistance\(p, site\) : null/)
    assert.match(svc, /worksite: site \? \{ name: site\.name, located: validPosition\(site\.latitude, site\.longitude\) !== null \} : null/)
  })
  it("signalement seul : ni le badgeage ni la validation ne dépendent de la distance", () => {
    const core = code(read("src/lib/hr-hours/attendance.core.ts"))
    const assess = core.slice(core.indexOf("export function assessDay("), core.indexOf("export function teamScopeOf("))
    assert.doesNotMatch(assess, /distance|inZone|WORKSITE_ZONE/)
    const punch = svc.slice(svc.indexOf("async function punchInTx("), svc.indexOf("export function punchFromPhone("))
    assert.doesNotMatch(punch, /punchDistance|distanceMeters|inZone/)
    assert.doesNotMatch(svc.slice(svc.indexOf("async function validateInTx(")), /punchDistance|inZone/)
  })
  it("écran : distance lisible, repère « Loin du chantier », jamais de coordonnées affichées ; le salarié est prévenu", () => {
    const view = read("src/components/hr-hours/AttendanceDayView.tsx")
    assert.match(view, /\{p\.distance && <span className=\{`text-xs \$\{p\.distance\.inZone \? "text-slate-500" : "font-medium text-amber-800"\}`\}>à \{fmtDistance\(p\.distance\.meters\)\} du chantier<\/span>\}/)
    assert.match(view, /r\.punches\.some\(\(p\) => !p\.voided && p\.distance && !p\.distance\.inZone\) && <span[^>]*>Loin du chantier<\/span>/)
    assert.match(view, /adresse non située : distance inconnue/)
    assert.doesNotMatch(code(view), /\.lat\b|\.lng\b|latitude|longitude/)
    assert.match(read("src/components/pointage/PunchWidget.tsx"), /votre responsable voit la distance qui la sépare du chantier choisi/)
  })
  it("aucune migration dans ce lot", () => {
    assert.deepEqual(readdirSync("prisma/migrations").filter((d) => d > "20261216090000_z" && d < "20261217090000"), [], "aucune migration entre celle du lot 11 et celle du lot 15")
  })
})
