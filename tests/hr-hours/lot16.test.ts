/**
 * Heures RH, lot 16 — messagerie interne : l'auteur modifie ou supprime son message pendant 15 minutes.
 * Tests purs (règle) et de câblage (service, route, actions, écran, migration).
 */
import { describe, it } from "node:test"
import assert from "node:assert/strict"
import { readFileSync, readdirSync } from "node:fs"
import { CHANGE_WINDOW_MS, CHAT_ERRORS, DELETED_LABEL, changeDeadline, planChange } from "@/lib/hr-hours/staff-chat.core"

const read = (p: string) => readFileSync(p, "utf8")
const t = (iso: string) => new Date(iso)
const SENT = t("2026-12-09T09:00:00.000Z")
const message = (over: Partial<{ authorId: string; createdAt: Date; deletedAt: Date | null }> = {}) => ({ authorId: "eA", createdAt: SENT, deletedAt: null, ...over })

describe("règle : qui peut changer un message, et jusqu'à quand", () => {
  it("15 minutes après l'envoi, borne comprise", () => {
    assert.equal(CHANGE_WINDOW_MS, 900_000)
    assert.equal(changeDeadline(SENT).toISOString(), "2026-12-09T09:15:00.000Z")
    assert.deepEqual(planChange(message(), "eA", SENT), { ok: true, value: true })
    assert.deepEqual(planChange(message(), "eA", t("2026-12-09T09:15:00.000Z")), { ok: true, value: true })
    assert.deepEqual(planChange(message(), "eA", t("2026-12-09T09:15:00.001Z")), { ok: false, error: CHAT_ERRORS.tooLate })
  })
  it("l'auteur seulement ; message inconnu ou déjà supprimé refusé", () => {
    assert.deepEqual(planChange(message(), "eB", SENT), { ok: false, error: CHAT_ERRORS.notYours })
    assert.deepEqual(planChange(null, "eA", SENT), { ok: false, error: CHAT_ERRORS.message })
    assert.deepEqual(planChange(message({ deletedAt: t("2026-12-09T09:01:00Z") }), "eA", t("2026-12-09T09:02:00Z")), { ok: false, error: CHAT_ERRORS.alreadyDeleted })
  })
  it("l'ordre des refus ne révèle rien à un autre que l'auteur : « pas le vôtre » passe avant « trop tard » et « déjà supprimé »", () => {
    assert.equal((planChange(message({ deletedAt: SENT }), "eB", t("2027-01-01T00:00:00Z")) as { error: string }).error, CHAT_ERRORS.notYours)
    assert.equal(DELETED_LABEL, "Message supprimé")
  })
})

describe("câblage du service", () => {
  const service = read("src/lib/hr-hours/staff-chat.service.ts")
  it("modifier et supprimer : dans une transaction, participation vérifiée, règle appliquée, écriture bornée à l'auteur et au message vivant", () => {
    assert.match(service, /async function changeable\([\s\S]*?await participation\(tx, self, conversationId\)[\s\S]*?where: \{ id: messageId, conversationId, companyId: self\.companyId \}[\s\S]*?planChange\(message, self\.employeeId, now\)/)
    for (const fn of ["editMessage", "deleteMessage"]) {
      const body = new RegExp(`export async function ${fn}\\([\\s\\S]*?\\n}\\n`).exec(service)?.[0] ?? ""
      assert.match(body, /db\.\$transaction\(async \(tx\) =>[\s\S]*?await changeable\(tx, self, conversationId, messageId, now\)/, fn)
      assert.match(body, /updateMany\(\{ where: \{ id: messageId, companyId: self\.companyId, authorId: self\.employeeId, deletedAt: null \}/, fn)
      assert.doesNotMatch(body, /notification|historyLog|console\./, `${fn} : ni notification, ni journal, ni trace du texte`)
    }
  })
  it("supprimer efface le texte ; modifier repasse par la mise en forme d'un message", () => {
    // Lot 18 : la suppression efface aussi la pièce jointe ; le texte d'un message qui en porte une peut être vidé.
    assert.match(service, /data: \{ body: "", editedAt: null, deletedAt: now(, attachmentName: null, attachmentType: null, attachmentSize: null)? \}/)
    assert.match(service, /export async function editMessage\([^)]*\)[^{]*\{[\s\S]*?const body = plan(Optional)?Body\(rawBody(, current\.value\.hasAttachment)?\)\n    ?if \(!body\.ok\) return body/)
    assert.match(service, /data: \{ body: body\.value, editedAt: now \}/)
  })
  it("le fil ne rend jamais le texte d'un message supprimé ; l'échéance n'est donnée qu'à l'auteur", () => {
    assert.match(service, /body: deleted \? "" : m\.body/)
    assert.match(service, /changeableUntil: mine && !deleted \? changeDeadline\(m\.createdAt\)\.toISOString\(\) : null/)
    assert.match(service, /lastPreview: last \? \(last\.deletedAt \? DELETED_LABEL : (last\.body \? preview\(last\.body\) : last\.attachmentName \? ATTACHMENT_LABEL : )?preview\(last\.body\)\) : null/)
  })
  it("changements depuis la dernière relève : participation exigée, société de la session, recherche bornée à 15 minutes en arrière", () => {
    const body = /export async function changedSince\([\s\S]*?\n}\n/.exec(service)?.[0] ?? ""
    assert.match(body, /if \(!\(await participation\(db, self, conversationId\)\)\) return null/)
    assert.match(body, /where: \{ conversationId, companyId: self\.companyId, createdAt: \{ gt: new Date\(after\.getTime\(\) - CHANGE_WINDOW_MS\) \}, OR: \[\{ editedAt: \{ gt: after \} \}, \{ deletedAt: \{ gt: after \} \}\] \}/)
    assert.match(body, /take: THREAD_PAGE/)
  })
})

describe("câblage de la route, des actions et de l'écran", () => {
  it("route de relève : mêmes gardes qu'avant, et les changements dans la même réponse", () => {
    const route = read("src/app/(dashboard)/messagerie/[id]/messages/route.ts")
    assert.ok(route.indexOf("resolveHrSelf()") < route.indexOf("changedSince("))
    assert.ok(route.indexOf("if (!messages) return none(404)") < route.indexOf("changedSince("))
    assert.match(route, /NextResponse\.json\(\{ messages, changed \}/)
  })
  it("actions : personne de la session, identifiants validés, texte borné, jamais journalisé", () => {
    const actions = read("src/lib/actions/hr-messaging.actions.ts")
    for (const fn of ["editMessageAction", "deleteMessageAction"]) {
      const body = new RegExp(`export async function ${fn}\\([\\s\\S]*?\\n}\\n`).exec(actions)?.[0] ?? ""
      assert.match(body, /const self = await me\(\)\n  if \(!self\) return \{ ok: false, error: CHAT_ERRORS\.profile/, fn)
      assert.match(body, /id\(form, "conversationId"\), id\(form, "messageId"\)/, fn)
      assert.match(body, /serverNow\(\)/, fn)
      assert.doesNotMatch(body, /console\.error\([^)]*body/, fn)
      assert.doesNotMatch(body, /form\.get\("(authorId|employeeId|companyId)"\)|text\(form, "(authorId|employeeId|companyId)"\)/, fn)
    }
    assert.match(actions, /if \(body\.length > MAX_BODY \* 2\) return \{ ok: false, error: CHAT_ERRORS\.body, done: prev\.done \}/)
  })
  it("écran : boutons sur ses messages encore modifiables, confirmation avant suppression, mentions « modifié » et « Message supprimé »", () => {
    const view = read("src/components/hr-hours/ChatThread.tsx")
    assert.match(view, /m\.mine && !m\.deleted && m\.changeableUntil && now <= Date\.parse\(m\.changeableUntil\)/)
    assert.match(view, />Modifier<\/button>[\s\S]*?>Supprimer<\/button>/)
    assert.match(view, /Supprimer ce message \? Son texte(\{m\.attachment \? " et sa pièce jointe seront effacés" : " sera effacé"\}| sera effacé) pour tout le monde/)
    assert.match(view, /m\.deleted\s*\? <p className="italic opacity-80">Message supprimé<\/p>/)
    assert.match(view, /m\.edited && !m\.deleted \? " · modifié" : ""/)
    assert.match(view, /pendant les 15 minutes qui suivent son envoi/)
    assert.doesNotMatch(view, /dangerouslySetInnerHTML|window\.confirm|confirm\(/)
    assert.match(view, /current\.map\(\(m\) => changed\.get\(m\.id\) \?\? m\)/, "un message changé remplace sa version affichée")
  })
})

describe("migration", () => {
  const NAME = "20261218090000_hr_staff_message_edit_delete"
  const sql = read(`prisma/migrations/${NAME}/migration.sql`).split("\n").filter((l) => !l.startsWith("--")).join("\n")
  it("après celle du lot 15 ; une seule table ; deux colonnes facultatives ; aucune donnée touchée", () => {
    const dirs = readdirSync("prisma/migrations").filter((d) => /^\d{14}_/.test(d)).sort()
    assert.ok(dirs.includes(NAME) && dirs.indexOf(NAME) > dirs.indexOf("20261217090000_hr_payroll_holiday_hours"))
    assert.deepEqual([...new Set([...sql.matchAll(/ALTER TABLE "([a-z_]+)"/g)].map((m) => m[1]))], ["staff_messages"])
    assert.deepEqual([...sql.matchAll(/ADD COLUMN "([a-zA-Z]+)" ([A-Z()0-9]+)(.*);/g)].map((m) => [m[1], m[2], m[3]]), [["editedAt", "TIMESTAMP(3)", ""], ["deletedAt", "TIMESTAMP(3)", ""]])
    assert.doesNotMatch(sql, /CREATE TABLE|DROP TABLE|DROP COLUMN|ALTER COLUMN|RENAME|TRUNCATE|\bINSERT\b|DELETE FROM|\bUPDATE "|ADD COLUMN[^;]*NOT NULL/)
  })
  it("la borne du texte est élargie, pas relâchée : vivant = 1 à 2000 caractères, supprimé = vide", () => {
    assert.deepEqual([...sql.matchAll(/(DROP|ADD) CONSTRAINT "([a-z_A-Z]+)"/g)].map((m) => `${m[1]} ${m[2]}`), ["DROP staff_messages_body_bound", "ADD staff_messages_body_bound", "ADD staff_messages_change_after_creation", "ADD staff_messages_deleted_not_edited"])
    assert.match(sql, /CHECK \(\("deletedAt" IS NULL AND char_length\("body"\) BETWEEN 1 AND 2000\) OR \("deletedAt" IS NOT NULL AND "body" = ''\)\)/)
  })
  it("schéma Prisma aligné", () => {
    const model = /model StaffMessage \{[\s\S]*?\n\}/.exec(read("prisma/schema.prisma"))?.[0] ?? ""
    assert.match(model, /editedAt\s+DateTime\?/)
    assert.match(model, /deletedAt\s+DateTime\?/)
  })
})
