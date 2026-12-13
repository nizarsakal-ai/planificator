// Signature du contrat avec code : transport réel des e-mails (compte Resend existant, expéditeur vérifié) et secret
// serveur existant (AUTH_SECRET / NEXTAUTH_SECRET) mêlé à l'empreinte des codes. Rien n'est journalisé du contenu.
import { Resend } from "resend"
import { resolveSender } from "@/lib/mail/sender"
import { isContractSignatureOtpEnabled } from "@/lib/hr-hours/contract-signature.core"
import type { ContractSignatureDeps } from "@/lib/hr-hours/contract-signature.service"

export function contractSignatureDeps(): ContractSignatureDeps {
  return {
    enabled: isContractSignatureOtpEnabled(),
    appUrl: process.env.NEXTAUTH_URL,
    pepper: process.env.AUTH_SECRET ?? process.env.NEXTAUTH_SECRET ?? "",
    send: async ({ to, subject, text, idempotencyKey }) => {
      const result = await new Resend(process.env.RESEND_API_KEY).emails.send({ from: resolveSender(), to, subject, text }, { idempotencyKey })
      if (result.error || !result.data?.id) throw new Error("MAIL_UNCONFIRMED")
    },
  }
}
