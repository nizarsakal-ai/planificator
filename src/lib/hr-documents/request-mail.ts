// Dossier salarié, lot 2 : une demande de pièce RH prévient le salarié par e-mail (si le courrier RH est actif).
// Jamais bloquant : la demande reste enregistrée même si l'e-mail échoue. Aucune adresse fictive (.invalid) n'est visée.
import { hrDb } from "./runtime"

export async function notifyHrRequest(companyId: string, employeeId: string, body: string): Promise<void> {
  if (process.env.HR_DOCUMENT_MAIL_ENABLED !== "true") return
  try {
    const employee = await hrDb().employee.findFirst({
      where: { id: employeeId, companyId, active: true },
      select: { firstName: true, user: { select: { email: true, active: true } } },
    })
    const to = employee?.user?.active ? employee.user.email : null
    if (!employee || !to || to.toLowerCase().endsWith(".invalid")) return
    const { sendHrDocumentRequestEmail } = await import("@/lib/email")
    await sendHrDocumentRequestEmail({ to, firstName: employee.firstName, request: body })
  } catch (error) {
    console.error("[hr-documents] e-mail de demande de pièce non envoyé", { name: error instanceof Error ? error.name : typeof error })
  }
}
