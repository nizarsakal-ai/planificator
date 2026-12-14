/**
 * Heures RH, lot 6 : contrôles statiques (migration additive, drapeaux, gardes, autorités, confidentialité, périmètre).
 * Données synthétiques uniquement, aucune base.
 */
import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { existsSync, readFileSync, readdirSync } from "node:fs"
import { describe, it } from "node:test"
import { adresseApresSucces, retour } from "@/lib/actions/retour-action"
import { destinationNotification } from "@/components/notifications/notification-lien"
import { PUNCH_SOURCES, SOURCE_LABEL } from "@/lib/hr-hours/attendance.core"

const MIGRATION_DIR = "20261213090000_hr_messaging_device_badges"
const sql = readFileSync(`prisma/migrations/${MIGRATION_DIR}/migration.sql`, "utf8")
const read = (f: string) => readFileSync(f, "utf8")
const code = (src: string) => src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\{\/\*[\s\S]*?\*\/\}/g, "").split("\n").filter((l) => !/^\s*\/\//.test(l)).join("\n")
const NEW_TABLES = ["staff_conversations", "staff_participants", "staff_messages", "employee_device_badges"]
const CHAT = "src/app/(dashboard)/messagerie"
const READERS = "src/app/(dashboard)/planning-horaire/pointeuses/page.tsx"

describe("migration du lot 6", () => {
  const body = sql.split("\n").filter((l) => !l.startsWith("--")).join("\n")
  it("additive : quatre tables neuves, une colonne sur les badgeages, une valeur dans deux énumérations", () => {
    assert.ok(readdirSync("prisma/migrations").includes(MIGRATION_DIR))
    assert.doesNotMatch(body, /\bDROP\b|\bTRUNCATE\b|\bINSERT\b|\bRENAME\b|CREATE TYPE/i)
    assert.doesNotMatch(body.replace(/ON (?:DELETE|UPDATE) (?:RESTRICT|CASCADE)/g, ""), /\bUPDATE\b|\bDELETE\b/i)
    assert.deepEqual([...body.matchAll(/ALTER TYPE "(\w+)" ADD VALUE IF NOT EXISTS '(\w+)'/g)].map((m) => `${m[1]}.${m[2]}`), ["NotificationType.STAFF_MESSAGE", "PunchSource.DEVICE"])
    assert.equal([...body.matchAll(/ALTER TYPE/g)].length, 2)
    assert.deepEqual([...body.matchAll(/CREATE TABLE "([a-z_]+)"/g)].map((m) => m[1]), NEW_TABLES)
    assert.deepEqual([...body.matchAll(/ALTER TABLE "([a-z_]+)" ADD COLUMN ([^;]+);/g)].map((m) => `${m[1]}: ${m[2]}`), ['timeclock_events: "deviceKey" TEXT'])
    for (const m of body.matchAll(/(?:ALTER TABLE|CREATE TABLE|ON) "([a-z_]+)"/g)) assert.ok([...NEW_TABLES, "timeclock_events"].includes(m[1]), m[1])
    assert.doesNotMatch(body, /"employees" (?:ADD|ALTER)|ALTER TABLE "notifications"|"hr_messages"/, "salariés, notifications et fil RH existants non modifiés")
  })
  it("la valeur ajoutée à l'énumération n'est pas utilisée telle quelle dans la même transaction", () => {
    assert.match(body, /"source"::text = 'DEVICE'/)
    assert.doesNotMatch(body, /"source" = 'DEVICE'/)
  })
  it("société toujours cohérente ; aucune suppression en cascade ; bornes en base", () => {
    for (const [t, col] of [["staff_participants", "employeeId"], ["staff_messages", "authorId"], ["employee_device_badges", "employeeId"]]) assert.match(sql, new RegExp(`"${t}_${col}_companyId_fkey"\\s+FOREIGN KEY \\("${col}", "companyId"\\) REFERENCES "employees"\\("id", "companyId"\\)\\s+ON DELETE RESTRICT`), t)
    for (const t of ["staff_participants", "staff_messages"]) assert.match(sql, new RegExp(`"${t}_conversationId_companyId_fkey"\\s+FOREIGN KEY \\("conversationId", "companyId"\\) REFERENCES "staff_conversations"\\("id", "companyId"\\)\\s+ON DELETE RESTRICT`), t)
    assert.doesNotMatch(sql, /ON DELETE CASCADE/)
    for (const c of ["timeclock_events_device_traced", "staff_conversations_kind", "staff_conversations_title_bound", "staff_messages_body_bound", "employee_device_badges_code_shape"]) assert.ok(sql.includes(c), c)
    for (const i of ['"timeclock_events_companyId_deviceKey_key" ON "timeclock_events"("companyId", "deviceKey")', '"staff_conversations_companyId_directKey_key" ON "staff_conversations"("companyId", "directKey")', '"staff_participants_conversationId_employeeId_key" ON "staff_participants"("conversationId", "employeeId")', '"employee_device_badges_companyId_badgeCode_key" ON "employee_device_badges"("companyId", "badgeCode")']) assert.ok(sql.includes(`CREATE UNIQUE INDEX ${i}`), i)
  })
  it("schéma Prisma : mêmes tables et mêmes valeurs", () => {
    const schema = read("prisma/schema.prisma")
    for (const t of NEW_TABLES) assert.ok(schema.includes(`@@map("${t}")`), t)
    assert.match(schema, /STAFF_MESSAGE\n\}/)
    assert.match(schema, /MANUAL\n\s+DEVICE[^\n]*\n\}/)
    assert.match(schema, /deviceKey\s+String\?/)
    assert.deepEqual([...PUNCH_SOURCES], ["PHONE", "KIOSK", "MANUAL", "DEVICE"])
    assert.equal(SOURCE_LABEL.DEVICE, "Pointeuse")
  })
  it("script Neon : même corps que la migration, empreinte exacte, gardes de base, de rejeu et d'ordre", () => {
    const runbook = read(`docs/runbooks/neon-${MIGRATION_DIR}.sql`)
    assert.ok(runbook.includes(sql.trimEnd()))
    assert.ok(runbook.includes(`'${createHash("sha256").update(readFileSync(`prisma/migrations/${MIGRATION_DIR}/migration.sql`)).digest("hex")}'`))
    assert.match(runbook, /current_database\(\) <> 'neondb'/)
    assert.match(runbook, new RegExp(`Migration ${MIGRATION_DIR} déjà appliquée`))
    assert.match(runbook, /Migration préalable 20261212090000_hr_comfort_availability_replacement_deadlines absente/)
    assert.equal([...runbook.matchAll(/^BEGIN;$/gm)].length, 1)
    assert.equal([...runbook.matchAll(/^COMMIT;$/gm)].length, 1)
  })
})

describe("messagerie : gardes et autorités", () => {
  const actions = code(read("src/lib/actions/hr-messaging.actions.ts"))
  const service = code(read("src/lib/hr-hours/staff-chat.service.ts"))
  const route = code(read(`${CHAT}/[id]/messages/route.ts`))
  it("pages : drapeau avant tout, fiche de la session ; conversation étrangère = 404", () => {
    for (const f of [`${CHAT}/page.tsx`, `${CHAT}/[id]/page.tsx`]) {
      const src = code(read(f))
      assert.match(src, /const self = await hrMessagingPageAccess\(\)/, f)
      assert.ok(src.indexOf("hrMessagingPageAccess()") < src.indexOf("prisma,"), `${f} : garde avant la base`)
    }
    assert.match(code(read(`${CHAT}/[id]/page.tsx`)), /if \(!thread\) notFound\(\)/)
    assert.match(code(read("src/lib/hr-hours/access.ts")), /export async function hrMessagingPageAccess\(\)[^}]*if \(!isHrMessagingEnabled\(\)\) notFound\(\)/)
  })
  it("actions : drapeau puis session ; ni société ni auteur lus d'un formulaire", () => {
    assert.match(actions, /^"use server"/)
    assert.match(actions, /async function me\(\)[^}]*if \(!isHrMessagingEnabled\(\)\) return null\s+const self = await resolveHrSelf\(\)/)
    for (const name of ["openDirectAction", "createGroupAction", "sendMessageAction"]) assert.match(actions, new RegExp(`export async function ${name}\\([^)]*\\)[^{]*\\{\\s+const self = await me\\(\\)`), name)
    assert.doesNotMatch(actions, /"companyId"|"authorId"|"userId"|"self"/)
    assert.match(actions, /const admin = await resolveHrHoursAccess\(\)\s+if \(!admin\.ok \|\| admin\.context\.companyId !== self\.companyId\) return back\(CHAT_ERRORS\.adminOnly\)/, "groupe réservé aux administrateurs")
  })
  it("relève : 404 lot éteint, 401 sans session, 403 sans fiche, 404 sans participation ; jamais en cache", () => {
    assert.ok(route.indexOf("isHrMessagingEnabled()") < route.indexOf("resolveHrSelf()"))
    assert.ok(route.indexOf("resolveHrSelf()") < route.indexOf("pollThread("))
    for (const s of ["return none(404)", "return none(401)", "return none(403)", "return none(400)", "if (!messages) return none(404)"]) assert.ok(route.includes(s), s)
    assert.match(route, /"Cache-Control": "private, no-store"/)
    assert.doesNotMatch(route, /export async function (?:POST|PUT|PATCH|DELETE)/)
  })
  it("service : chaque lecture et écriture est bornée par la société et la participation", () => {
    for (const fn of ["openThread", "pollThread", "postMessage"]) assert.match(service, new RegExp(`export async function ${fn}\\([\\s\\S]*?const part = await participation\\(`), fn)
    assert.match(service, /staffParticipant\.findFirst\(\{ where: \{ conversationId, companyId: self\.companyId, employeeId: self\.employeeId \}/)
    for (const m of service.matchAll(/\.(?:findMany|findFirst|count)\(\{\s*where: \{([^\n]*)/g)) assert.match(m[1], /companyId/, m[0])
  })
  it("confidentialité : le texte d'un message ne part ni au journal, ni en notification, ni dans les journaux techniques", () => {
    assert.doesNotMatch(service, /console\./)
    assert.match(service, /message: `\$\{fullName\(author\)\} vous a écrit dans la messagerie\.`/)
    assert.doesNotMatch(service, /historyLog\.create\([^)]*body/)
    for (const m of actions.matchAll(/console\.error\(([^\n]*)\)/g)) assert.doesNotMatch(m[1], /body|form|result/, m[0])
  })
  it("affichage : un message est rendu comme du texte, jamais interprété", () => {
    const thread = read("src/components/hr-hours/ChatThread.tsx")
    assert.doesNotMatch(thread, /dangerouslySetInnerHTML|innerHTML/)
    assert.match(thread, /whitespace-pre-wrap break-words">\{m\.body\}/)
    assert.match(thread, /document\.visibilityState === "visible"/, "pas de relève quand l'onglet est caché")
  })
  it("notification : ouvre la conversation, ou la messagerie à défaut", () => {
    assert.equal(destinationNotification({ type: "STAFF_MESSAGE", link: "/messagerie/abc" }), "/messagerie/abc")
    assert.equal(destinationNotification({ type: "STAFF_MESSAGE", link: null }), "/messagerie")
    assert.equal(destinationNotification({ type: "STAFF_MESSAGE", link: "//evil.test" }), "/messagerie")
  })
})

describe("pointeuses : gardes et périmètre", () => {
  const actions = code(read("src/lib/actions/hr-badge-reader.actions.ts"))
  it("page : drapeau du lot puis administrateur, avant toute lecture", () => {
    const src = code(read(READERS))
    assert.match(src, /const ctx = await hrBadgeReaderPageAccess\(\)\s+if \(!ctx\) return <AdminOnlyNotice \/>/)
    assert.ok(src.indexOf("hrBadgeReaderPageAccess()") < src.indexOf("listBadges("))
    assert.match(code(read("src/lib/hr-hours/access.ts")), /export async function hrBadgeReaderPageAccess\(\)[^}]*if \(!isHrBadgeReaderEnabled\(\)\) notFound\(\)\s+return hrHoursPageAccess\(\)/)
  })
  it("actions : toutes passent par la garde (drapeau puis administrateur) ; la société vient de la session", () => {
    assert.match(actions, /^"use server"/)
    assert.match(actions, /async function guard\(\)[^}]*if \(!isHrBadgeReaderEnabled\(\)\) throw new HrHoursAccessError\("MODULE_DISABLED"\)\s+return requireHrHoursAdmin\(\)/)
    const exported = [...actions.matchAll(/export async function (\w+)/g)].map((m) => m[1])
    assert.deepEqual(exported, ["setBadgeAction", "clearBadgeAction", "previewDeviceImportAction", "confirmDeviceImportAction"])
    assert.equal([...actions.matchAll(/return run\(async \(ctx\)/g)].length + [...actions.matchAll(/return guarded\(async \(ctx\)/g)].length, 4)
    assert.doesNotMatch(actions, /"companyId"|"userId"/)
  })
  it("l'aperçu n'écrit rien ; la confirmation recontrôle chaque ligne et recalcule tout", () => {
    assert.match(actions, /processDeviceRows\(prisma, ctx, parsed\.value\.rows, serverNow\(\), \{ dryRun: true \}\)/)
    assert.match(actions, /processDeviceRows\(prisma, ctx, rows, serverNow\(\), \{ dryRun: false \}\)/)
    assert.match(actions, /normalizeBadge\(badge\) !== badge/)
    assert.match(actions, /raw\.length > 400_000/)
    const attendance = code(read("src/lib/hr-hours/attendance.service.ts"))
    assert.match(attendance, /if \(opts\.dryRun\) throw new DryRunRollback\(outcomes\)/)
    assert.ok(attendance.indexOf("if (opts.dryRun) throw new DryRunRollback(outcomes)") < attendance.indexOf("Relevé de pointeuse importé pour"), "aperçu annulé avant le résumé du jour et le journal")
  })
  it("aucune liaison réseau avec un appareil : ni adresse, ni appel sortant, ni route d'écoute", () => {
    for (const f of ["src/lib/hr-hours/badge-reader.core.ts", "src/lib/hr-hours/badge-reader.service.ts", "src/lib/actions/hr-badge-reader.actions.ts"]) assert.doesNotMatch(code(read(f)), /fetch\(|https?:\/\/|net\.|dgram|iclock/, f)
    assert.equal(existsSync("src/app/api/iclock"), false)
  })
  it("retour des actions : la page des pointeuses est rouverte, jamais prise pour cible", () => {
    assert.equal(adresseApresSucces(retour(true, "Badge 12 enregistré."), "/planning-horaire/pointeuses"), "/planning-horaire/pointeuses?ok=Badge+12+enregistr%C3%A9.")
    assert.equal(adresseApresSucces(retour(true, "ok", "/planning-horaire/pointeuses"), "/x"), null)
    assert.equal(adresseApresSucces(retour(true, "ok"), "/messagerie"), null)
  })
})

describe("onglets et liens du lot 6", () => {
  it("onglet « Pointeuses » et lien « Messagerie » : chacun sous son drapeau", () => {
    const tabs = code(read("src/components/hr-hours/HrHoursTabs.tsx"))
    assert.match(tabs, /\{ key: "pointeuses", label: "Pointeuses", href: "\/planning-horaire\/pointeuses" \}/)
    assert.match(tabs, /\{ key: "messagerie", label: "Messagerie", href: "\/messagerie" \}/)
    assert.match(tabs, /\(!BADGE_READER_TABS\.includes\(t\.key\) \|\| isHrBadgeReaderEnabled\(\)\)/)
    assert.match(tabs, /\(!MESSAGING_TABS\.includes\(t\.key\) \|\| isHrMessagingEnabled\(\)\)/)
  })
  it("espace du salarié : lien vers la messagerie seulement si le lot est allumé", () => {
    for (const f of ["src/app/(dashboard)/planning/moi/page.tsx", "src/app/(dashboard)/mes-absences/page.tsx"]) assert.match(read(f), /\{isHrMessagingEnabled\(\) && \(\s+<p[^>]*>\s+<a href="\/messagerie"/, f)
  })
  it("périmètre : le fil privé RH des documents et la navigation figée ne sont pas touchés", () => {
    for (const f of ["src/lib/hr-hours/staff-chat.service.ts", "src/lib/actions/hr-messaging.actions.ts"]) assert.doesNotMatch(code(read(f)), /hrMessage|hr-documents|HrDocument/, f)
    // 13/12/2026 — « Messagerie » entre au menu à la demande du gérant, par une entrée composée (drapeau serveur) ; les listes
    // de base par rôle restent figées et « pointeuses » reste hors menu.
    const nav = read("src/lib/navigation/nav-config.ts")
    assert.doesNotMatch(nav, /pointeuses/)
    assert.equal(nav.match(/href: "\/messagerie"/g)?.length, 1, "une seule entrée, celle de MESSAGING_NAV_ITEM")
    assert.match(nav, /export const MESSAGING_NAV_ITEM: NavItem = \{ label: "Messagerie", href: "\/messagerie"/)
  })
  it("dictée au micro : le fil réutilise la dictée du navigateur, sans envoi automatique ni service ajouté", () => {
    const thread = read("src/components/hr-hours/ChatThread.tsx")
    assert.match(thread, /import \{ useDictation \} from "@\/components\/copilot\/copilot-field"/)
    assert.match(thread, /dictation\.supported && \(\s+<Button type="button"/, "bouton affiché seulement si le navigateur sait dicter, et qui ne soumet pas le formulaire")
    assert.match(thread, /\.slice\(0, 2000\)/, "texte dicté borné comme le champ")
    assert.doesNotMatch(code(thread), /MediaRecorder|getUserMedia|requestSubmit\(\)[^}]*dictation/, "aucun enregistrement audio, aucun envoi déclenché par la dictée")
  })
})
