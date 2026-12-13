// Heures RH, lot 5 : lecture d'un classeur Excel de salariés et classeur modèle. Le fichier vient de l'utilisateur : seule
// la première feuille est lue, bornée en lignes et en colonnes ; chaque cellule est réduite à son texte (jamais évaluée).
import ExcelJS from "exceljs"
import { IMPORT_COLUMNS, MAX_IMPORT_ROWS } from "@/lib/hr-hours/comfort.core"

const MAX_COLUMNS = 30
const MAX_CELL = 300

function cellText(value: ExcelJS.CellValue): string {
  if (value === null || value === undefined) return ""
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? "" : value.toISOString().slice(0, 10)
  if (typeof value === "object") {
    const o = value as { text?: unknown; result?: unknown; richText?: { text?: unknown }[] }
    if (Array.isArray(o.richText)) return o.richText.map((p) => (typeof p.text === "string" ? p.text : "")).join("")
    if (typeof o.text === "string") return o.text
    if (o.result !== undefined && o.result !== null) return cellText(o.result as ExcelJS.CellValue)
    return ""
  }
  return String(value)
}

/** Première feuille : ligne d'en-tête puis lignes de données, en texte. `null` si le fichier n'est pas un classeur lisible. */
export async function readEmployeeWorkbook(bytes: ArrayBuffer): Promise<{ header: string[]; rows: string[][] } | null> {
  const wb = new ExcelJS.Workbook()
  try { await wb.xlsx.load(bytes) } catch { return null }
  const ws = wb.worksheets[0]
  if (!ws) return null
  const read = (n: number) => Array.from({ length: MAX_COLUMNS }, (_, i) => cellText(ws.getRow(n).getCell(i + 1).value).slice(0, MAX_CELL))
  const last = Math.min(ws.rowCount, MAX_IMPORT_ROWS * 3 + 1)
  const rows: string[][] = []
  for (let n = 2; n <= last; n++) rows.push(read(n))
  return { header: read(1), rows }
}

/** Classeur modèle : les titres attendus et une ligne d'exemple fictive. */
export async function employeeImportTemplate(): Promise<Buffer> {
  const wb = new ExcelJS.Workbook()
  wb.creator = "Planificator"
  const ws = wb.addWorksheet("Salariés")
  ws.addRow(IMPORT_COLUMNS.map((c) => c.label)).font = { bold: true }
  ws.addRow(["Camille", "Exemple", "camille.exemple@exemple.fr", "Maçon", "06 00 00 00 00", "15/01/2026", "CDI", "35", "", "12,50", "Équipe Nord", "oui"])
  ws.columns.forEach((c) => { c.width = 26 })
  return Buffer.from(await wb.xlsx.writeBuffer())
}
