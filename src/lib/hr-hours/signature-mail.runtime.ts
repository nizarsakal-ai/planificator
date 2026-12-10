// Heures RH, lot 30 : transport réel des e-mails de signature (compte Resend existant, expéditeur vérifié).
import { Resend } from "resend"
import { resolveSender } from "@/lib/mail/sender"
import { signatureMailEnabled } from "@/lib/hr-hours/signature-mail.core"
import type { SignatureMailDeps } from "@/lib/hr-hours/signature-mail.service"

export function signatureMailDeps(): SignatureMailDeps {
  return {
    enabled: signatureMailEnabled(),
    appUrl: process.env.NEXTAUTH_URL,
    send: async ({ to, subject, text, idempotencyKey }) => {
      const result = await new Resend(process.env.RESEND_API_KEY).emails.send({ from: resolveSender(), to, subject, text }, { idempotencyKey })
      if (result.error || !result.data?.id) throw new Error("MAIL_UNCONFIRMED")
    },
  }
}
