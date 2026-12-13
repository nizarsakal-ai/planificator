/**
 * RGPD : heures et pointages (6 ans), titres de séjour (5 ans après le départ), procès-verbaux de réception et réserves
 * (10 ans après la réception), sur une base PostgreSQL JETABLE migrée. Les âges sont posés avec l'horloge du serveur.
 * Preuve : seules les lignes échues partent ; la paie, les autres documents, les chantiers récents et les dates absentes
 * ne sont jamais touchés ; en base, procès-verbaux et réserves restent indestructibles hors purge vérifiée.
 * Exécution : TEST_PG_ADMIN_URL=… sh tests/billing/pg/with-disposable-db.sh hrpvret npm run test:hr-pv-retention:pg
 */
import assert from "node:assert/strict"
import { after, before, describe, it } from "node:test"
import { PrismaClient } from "@prisma/client"
import { purgeExpiredHrHours } from "@/lib/hr-hours/hr-hours-retention"
import { purgeExpiredResidencePermits, type FileErasure } from "@/lib/hr-documents/residence-permit-retention"
import { purgeExpiredReceptionReports } from "@/lib/reserves/reception-retention"

if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL requis (base PostgreSQL jetable migrée)")
const db = new PrismaClient()
const NOW = `(now() AT TIME ZONE 'UTC')`
const yearsAgo = (y: number, extraDays = 0) => `(${NOW} - interval '${y} years' - interval '${extraDays} days')`
const exec = (sql: string) => db.$executeRawUnsafe(sql)
const sqlError = async (fn: () => Promise<unknown>) => { try { await fn(); return "" } catch (e) { return e instanceof Error ? e.message : String(e) } }
const count = async (table: string, where: string) => Number((await db.$queryRawUnsafe<{ n: bigint }[]>(`SELECT count(*) AS n FROM "${table}" WHERE ${where}`))[0].n)

async function company(id: string) { await exec(`INSERT INTO companies(id,name,slug,"updatedAt") VALUES ('${id}','Société ${id}','${id.toLowerCase()}',now())`) }
async function employee(id: string, companyId: string, active = true) {
  await exec(`INSERT INTO users(id,email,password,"updatedAt") VALUES ('u-${id}','${id}@x.test','x',now())`)
  await exec(`INSERT INTO employees(id,"userId","companyId","firstName","lastName",active,"updatedAt") VALUES ('${id}','u-${id}','${companyId}','Jean','${id}',${active},now())`)
}
async function contract(id: string, employeeId: string, companyId: string, endYearsAgo: number | null) {
  const end = endYearsAgo === null ? "NULL" : `${yearsAgo(endYearsAgo)}::date`
  await exec(`INSERT INTO employee_contracts(id,"companyId","employeeId",type,"startDate","endDate","weeklyMinutes","createdById","updatedAt")
    VALUES ('${id}','${companyId}','${employeeId}','CDD',${yearsAgo(12)}::date,${end},2100,'admin',now())`)
}

before(async () => {
  for (const c of ["hA", "rA", "pA"]) await company(c)
})
after(async () => { await db.$disconnect() })

describe("heures et pointages : 6 ans, mois entiers, période de pré-paie clôturée", () => {
  const CUT = `date_trunc('month', ${yearsAgo(6)})::date`
  const ev = (id: string, day: string) => exec(`INSERT INTO timeclock_events(id,"companyId","employeeId","at","day",direction,source)
    VALUES ('${id}','hA','eH',(${day})::timestamp,(${day})::date,'IN','PHONE')`)
  before(async () => {
    await employee("eH", "hA")
    await ev("ev-old", `${CUT} - 1`)            // dernier jour du mois terminé il y a plus de 6 ans
    await ev("ev-cut", CUT)                      // premier jour du mois d'il y a 6 ans : gardé
    await ev("ev-young", `${yearsAgo(5)}::date`)
    await ev("ev-open", `${CUT} - 200`)          // mois dont la pré-paie est encore ouverte
    await ev("ev-closed", `${CUT} - 400`)        // mois dont la pré-paie est clôturée
    for (const [id, day, status] of [["pp-open", `${CUT} - 200`, "OPEN"], ["pp-closed", `${CUT} - 400`, "CLOSED"]] as const) {
      await exec(`INSERT INTO payroll_periods(id,"companyId",year,month,"createdById","updatedAt")
        VALUES ('${id}','hA',extract(year FROM (${day})::date)::int,extract(month FROM (${day})::date)::int,'admin',now())`)
      if (status === "CLOSED") await exec(`UPDATE payroll_periods SET status='CLOSED',snapshot='{"lines":[]}',"snapshotSha256"=repeat('a',64),"closedById"='admin',"closedAt"=now() WHERE id='${id}'`)
    }
    await exec(`INSERT INTO timeclocks(id,"employeeId","companyId",date,"updatedAt") VALUES ('tc-old','eH','hA',${CUT} - 40,now()),('tc-young','eH','hA',${yearsAgo(2)}::date,now())`)
    await exec(`INSERT INTO attendance_days(id,"companyId","employeeId",day,status,"plannedMinutes","workedMinutes","lateMinutes","validatedById")
      VALUES ('ad-old','hA','eH',${CUT} - 40,'PRESENT',420,420,0,'admin'),('ad-young','hA','eH',${yearsAgo(1)}::date,'PRESENT',420,420,0,'admin')`)
  })
  it("supprime les lignes échues, garde le reste, ne touche jamais la pré-paie", async () => {
    assert.deepEqual(await purgeExpiredHrHours(db), { eventsDeleted: 2, timeclocksDeleted: 1, attendanceDaysDeleted: 1, complete: true })
    const left = (await db.timeclockEvent.findMany({ select: { id: true }, orderBy: { id: "asc" } })).map((e) => e.id)
    assert.deepEqual(left, ["ev-cut", "ev-open", "ev-young"])
    assert.deepEqual((await db.timeclock.findMany({ select: { id: true } })).map((e) => e.id), ["tc-young"])
    assert.deepEqual((await db.attendanceDay.findMany({ select: { id: true } })).map((e) => e.id), ["ad-young"])
    assert.equal(await count("payroll_periods", `"companyId"='hA'`), 2)
    assert.equal((await db.payrollPeriod.findUniqueOrThrow({ where: { id: "pp-closed" } })).snapshotSha256, "a".repeat(64))
    assert.equal(await count("employees", `id='eH'`), 1)
  })
  it("idempotent", async () => {
    assert.deepEqual(await purgeExpiredHrHours(db), { eventsDeleted: 0, timeclocksDeleted: 0, attendanceDaysDeleted: 0, complete: true })
  })
})

describe("titres de séjour : 5 ans après la fin du dernier contrat, fiche désactivée", () => {
  let docSeq = 0
  async function doc(id: string, employeeId: string, category: string, versions = 1) {
    await exec(`INSERT INTO hr_documents(id,"companyId","employeeId",category,period,title,status,version,sha256,size,"driveFileId","rootId","uploadedById","uploadKey","uploadIntent")
      VALUES ('${id}','rA','${employeeId}','${category}','2015','Pièce ${id}','PUBLISHED',${versions},repeat('b',64),10,'f-${id}-v${versions}','root-rA','admin','k${++docSeq}','UPLOAD')`)
    for (let v = 1; v <= versions; v++) {
      await exec(`INSERT INTO hr_document_events(id,"companyId","documentId","actorId",action,version,"driveFileId",sha256) VALUES ('${id}-ev${v}','rA','${id}','admin','PUBLISHED',${v},'f-${id}-v${v}',repeat('b',64))`)
    }
  }
  async function deadline(id: string, employeeId: string, label: string, documentId?: string) {
    await exec(`INSERT INTO employee_deadlines(id,"companyId","employeeId",label,"dueDate","createdById","updatedAt","documentId")
      VALUES ('${id}','rA','${employeeId}','${label}','2016-05-01','admin',now(),${documentId ? `'${documentId}'` : "NULL"})`)
    await exec(`INSERT INTO employee_deadline_reminders(id,"companyId","deadlineId","dueDate","thresholdDays","recipientUserId") VALUES ('rm-${id}','rA','${id}','2016-05-01',30,'admin')`)
  }
  async function draft(employeeId: string) {
    await exec(`INSERT INTO hr_employee_drafts(id,"companyId","employeeId","createdById","createKey","birthDate",nationality,"identityExpiry","documentNumberEnd","sourceSha256")
      VALUES ('dr-${employeeId}','rA','${employeeId}','admin','ck-${employeeId}','1990-01-01','XYZ','2016-05-01','1234',repeat('c',64))`)
  }
  const erased: string[] = []
  const eraser = async (_c: string, _r: string, fileId: string): Promise<FileErasure> => {
    if (fileId.startsWith("f-p-drive")) return "KEEP"
    erased.push(fileId); return "DELETED"
  }
  before(async () => {
    await employee("e-gone", "rA", false); await contract("c1", "e-gone", "rA", 7); await contract("c2", "e-gone", "rA", 6)
    await doc("p-gone", "e-gone", "RESIDENCE_PERMIT", 2)
    await doc("pass-gone", "e-gone", "PASSPORT")
    await deadline("dl-linked", "e-gone", "Expiration", "p-gone")
    await deadline("dl-label", "e-gone", "Renouveler le Titre de séjour")
    await deadline("dl-visit", "e-gone", "Visite médicale")
    await exec(`INSERT INTO hr_messages(id,"companyId","employeeId","authorId","authorSide",kind,body,"documentId","createKey") VALUES ('msg1','rA','e-gone','admin','HR','DOCUMENT','Voici votre titre','p-gone','mk1')`)
    await draft("e-gone")
    // Partis il y a moins de 5 ans, encore actifs, contrat en cours, sans contrat : aucune date fiable ou délai non échu.
    await employee("e-recent", "rA", false); await contract("c3", "e-recent", "rA", 3); await doc("p-recent", "e-recent", "RESIDENCE_PERMIT"); await draft("e-recent")
    await employee("e-active", "rA", true); await contract("c4", "e-active", "rA", 7); await doc("p-active", "e-active", "RESIDENCE_PERMIT")
    await employee("e-open", "rA", false); await contract("c5", "e-open", "rA", 7); await contract("c6", "e-open", "rA", null); await doc("p-open", "e-open", "RESIDENCE_PERMIT")
    await employee("e-none", "rA", false); await doc("p-none", "e-none", "RESIDENCE_PERMIT"); await deadline("dl-none", "e-none", "Titre de séjour")
    // Éligible, mais le Drive refuse : rien n'est perdu.
    await employee("e-drive", "rA", false); await contract("c7", "e-drive", "rA", 8); await doc("p-drive", "e-drive", "RESIDENCE_PERMIT")
  })
  it("efface fichiers, lignes, échéances et champs de la fiche ; garde le message sans lien et les autres documents", async () => {
    const s = await purgeExpiredResidencePermits(db, eraser)
    assert.deepEqual(s, { employeesProcessed: 2, documentsDeleted: 1, filesDeleted: 2, documentsKept: 1, deadlinesDeleted: 2, draftsCleared: 1, complete: true })
    assert.deepEqual(erased.sort(), ["f-p-gone-v1", "f-p-gone-v2"])
    assert.equal(await count("hr_documents", `id='p-gone'`), 0)
    assert.equal(await count("hr_document_events", `"documentId"='p-gone'`), 0)
    assert.equal(await count("employee_deadlines", `id IN ('dl-linked','dl-label')`), 0)
    assert.equal(await count("employee_deadline_reminders", `"deadlineId" IN ('dl-linked','dl-label')`), 0)
    assert.equal(await count("employee_deadlines", `id='dl-visit'`), 1)
    assert.equal(await count("hr_documents", `id='pass-gone'`), 1, "le passeport n'est pas un titre de séjour")
    const msg = await db.hrMessage.findUniqueOrThrow({ where: { id: "msg1" } })
    assert.equal(msg.documentId, null); assert.equal(msg.body, "Voici votre titre")
    const dr = await db.hrEmployeeDraft.findUniqueOrThrow({ where: { employeeId: "e-gone" } })
    assert.deepEqual([dr.identityExpiry, dr.documentNumberEnd, dr.nationality, dr.sourceSha256], [null, null, null, null])
    assert.notEqual(dr.birthDate, null, "seuls les champs du titre sont effacés")
    assert.equal(await count("employees", `id='e-gone'`), 1)
    assert.equal(await count("employee_contracts", `"employeeId"='e-gone'`), 2)
  })
  it("ne touche jamais un salarié sans date de départ fiable ou parti depuis moins de 5 ans ; garde le document si le Drive refuse", async () => {
    for (const id of ["p-recent", "p-active", "p-open", "p-none", "p-drive"]) assert.equal(await count("hr_documents", `id='${id}'`), 1, id)
    assert.equal(await count("employee_deadlines", `id='dl-none'`), 1)
    assert.equal((await db.hrEmployeeDraft.findUniqueOrThrow({ where: { employeeId: "e-recent" } })).nationality, "XYZ")
  })
  it("idempotent (le document gardé est seulement recompté)", async () => {
    erased.length = 0
    const s = await purgeExpiredResidencePermits(db, eraser)
    assert.deepEqual(s, { employeesProcessed: 1, documentsDeleted: 0, filesDeleted: 0, documentsKept: 1, deadlinesDeleted: 0, draftsCleared: 0, complete: true })
    assert.deepEqual(erased, [])
  })
})

describe("procès-verbaux de réception et réserves : 10 ans après la dernière réception", () => {
  const png = `decode(repeat('00', 120), 'hex')`
  async function worksite(id: string) {
    await exec(`INSERT INTO worksites(id,name,"clientId","companyId","createdById","updatedAt") VALUES ('${id}','Chantier ${id}','cl-pA','pA','u-pAdmin',now())`)
  }
  const reserve = (id: string, ws: string, createdYearsAgo: number) =>
    `INSERT INTO worksite_reserves(id,"companyId","worksiteId",number,title,location,"createdById","createdAt","updatedAt")
     VALUES ('${id}','pA','${ws}','R-${id}','Fissure ${id}','Salon','admin',${yearsAgo(createdYearsAgo)},now())`
  const report = (id: string, ws: string, yearsBack: number, decision: string) =>
    `INSERT INTO reception_reports(id,"companyId","worksiteId",number,decision,"receptionDate","clientSignerName","companySignerName","signatureSha256","signaturePng",snapshot,"snapshotSha256","createdById")
     VALUES ('${id}','pA','${ws}','PV-${id}','${decision}',${yearsAgo(yearsBack)}::date,'Client Nom','Chef Nom',repeat('d',64),${png},'{"a":1}',repeat('e',64),'admin')`
  const link = (id: string, reportId: string, reserveId: string) =>
    `INSERT INTO reception_report_reserves(id,"companyId","reportId","reserveId") VALUES ('${id}','pA','${reportId}','${reserveId}')`
  const file = (id: string, reserveId: string) =>
    `INSERT INTO worksite_reserve_files(id,"companyId","reserveId",kind,sha256,mime,size,data,"originalName","createdById")
     VALUES ('${id}','pA','${reserveId}','FINDING',repeat('f',64),'image/png',120,${png},'photo.png','admin')`
  const inTx = (...sql: string[]) => db.$transaction(sql.map((s) => db.$executeRawUnsafe(s)))

  before(async () => {
    await exec(`INSERT INTO users(id,email,password,"updatedAt") VALUES ('u-pAdmin','padmin@x.test','x',now())`)
    await exec(`INSERT INTO clients(id,name,"companyId","updatedAt") VALUES ('cl-pA','Client','pA',now())`)
    for (const w of ["wOld", "wLift", "wYoung", "wNoPv", "wTwo"]) await worksite(w)
    // Réceptionné il y a 11 ans, une réserve inscrite avec sa photo : tout part.
    await inTx(reserve("r-old", "wOld", 11), report("pv-old", "wOld", 11, "WITH_RESERVES"), link("l-old", "pv-old", "r-old"), file("f-old", "r-old"))
    // Réceptionné il y a 11 ans, mais réserve levée il y a 2 ans : gardé.
    await inTx(reserve("r-lift", "wLift", 11), report("pv-lift", "wLift", 11, "WITH_RESERVES"), link("l-lift", "pv-lift", "r-lift"))
    await exec(`UPDATE worksite_reserves SET status='LIFTED',"liftedAt"=${yearsAgo(2)},"liftedById"='admin' WHERE id='r-lift'`)
    // Réceptionné il y a 9 ans : gardé.
    await exec(report("pv-young", "wYoung", 9, "WITHOUT_RESERVES"))
    // Réserve ancienne sans procès-verbal : pas de date de réception, gardée.
    await exec(reserve("r-nopv", "wNoPv", 12))
    // Deux procès-verbaux, le dernier il y a 8 ans : le plus ancien attend aussi (10 ans après la DERNIÈRE réception).
    await exec(report("pv-two-a", "wTwo", 12, "WITHOUT_RESERVES")); await exec(report("pv-two-b", "wTwo", 8, "WITHOUT_RESERVES"))
  })

  it("en base : aucune suppression hors purge annoncée, et la base revérifie l'âge elle-même", async () => {
    assert.match(await sqlError(() => exec(`DELETE FROM reception_reports WHERE id='pv-young'`)), /reception history immutable/)
    assert.match(await sqlError(() => exec(`DELETE FROM worksite_reserves WHERE id='r-nopv'`)), /worksite reserve cannot be deleted/)
    const announced = (sql: string) => sqlError(() => db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT set_config('planificator.retention_purge', 'on', true)`
      await tx.$executeRawUnsafe(sql)
    }))
    assert.match(await announced(`DELETE FROM reception_reports WHERE id='pv-young'`), /reception history immutable/, "9 ans : refusé")
    assert.match(await announced(`DELETE FROM reception_reports WHERE id='pv-two-a'`), /reception history immutable/, "réception plus récente sur le chantier")
    assert.match(await announced(`DELETE FROM reception_report_reserves WHERE id='l-lift'`), /reception history immutable/, "réserve levée récemment")
    assert.match(await announced(`DELETE FROM worksite_reserves WHERE id='r-nopv'`), /worksite reserve cannot be deleted/, "aucune réception")
    assert.match(await announced(`DELETE FROM worksite_reserves WHERE id='r-old'`), /worksite reserve cannot be deleted/, "encore inscrite à un procès-verbal")
    assert.match(await announced(`UPDATE reception_reports SET remarks='x' WHERE id='pv-old'`), /reception history immutable/, "jamais de modification")
    assert.match(await sqlError(() => exec(`TRUNCATE reception_reports CASCADE`)), /reception history immutable/)
    // L'autorisation ne dépasse pas la transaction.
    assert.match(await sqlError(() => exec(`DELETE FROM reception_reports WHERE id='pv-old'`)), /reception history immutable/)
  })
  it("supprime liens, photos, réserves et procès-verbaux du seul chantier échu", async () => {
    const s = await purgeExpiredReceptionReports(db)
    assert.deepEqual(s, { worksitesProcessed: 1, reportsDeleted: 1, reserveLinksDeleted: 1, reservesDeleted: 1, reserveFilesDeleted: 1, complete: true })
    assert.equal(await count("reception_reports", `"worksiteId"='wOld'`), 0)
    assert.equal(await count("worksite_reserves", `"worksiteId"='wOld'`), 0)
    assert.equal(await count("worksite_reserve_files", `id='f-old'`), 0)
    assert.equal(await count("worksites", `id='wOld'`), 1, "le chantier reste")
    for (const id of ["pv-lift", "pv-young", "pv-two-a", "pv-two-b"]) assert.equal(await count("reception_reports", `id='${id}'`), 1, id)
    for (const id of ["r-lift", "r-nopv"]) assert.equal(await count("worksite_reserves", `id='${id}'`), 1, id)
  })
  it("idempotent", async () => {
    assert.deepEqual(await purgeExpiredReceptionReports(db), { worksitesProcessed: 0, reportsDeleted: 0, reserveLinksDeleted: 0, reservesDeleted: 0, reserveFilesDeleted: 0, complete: true })
  })
})
