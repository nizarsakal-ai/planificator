import { Resend } from "resend"
import { resolveSender } from "@/lib/mail/sender"
import { hrDb } from "./runtime"
import { PrismaHrRepository } from "./repository"
import { deliverGroupedNotices,deliverNotice } from "./notification"
import type { Identity } from "./domain"
export function dispatchHrNotice(identity:Identity,documentId:string){
  return deliverNotice(new PrismaHrRepository(hrDb()),identity,documentId,{
    enabled:process.env.HR_DOCUMENT_MAIL_ENABLED==="true",appUrl:process.env.NEXTAUTH_URL??"",
    send:async({to,url,idempotencyKey})=>{
      const client=new Resend(process.env.RESEND_API_KEY)
      const result=await client.emails.send({from:resolveSender(),to,
        subject:"Un document est disponible dans votre espace personnel",
        text:`Un document est disponible dans votre espace personnel Planificator. Connectez-vous pour le consulter : ${url}\nCe message ne contient aucune pièce jointe.`,
      },{idempotencyKey})
      if(result.error||!result.data?.id)throw new Error("MAIL_UNCONFIRMED")
    },
  })
}
/** Un e-mail par salarié pour plusieurs documents publiés ensemble. */
export function dispatchGroupedHrNotices(identity:Identity,documentIds:readonly string[]){
  return deliverGroupedNotices(new PrismaHrRepository(hrDb()),identity,documentIds,{
    enabled:process.env.HR_DOCUMENT_MAIL_ENABLED==="true",appUrl:process.env.NEXTAUTH_URL??"",
    send:async({to,url,count,idempotencyKey})=>{
      const client=new Resend(process.env.RESEND_API_KEY)
      const what=count>1?`${count} documents sont disponibles`:"Un document est disponible"
      const result=await client.emails.send({from:resolveSender(),to,
        subject:`${what} dans votre espace personnel`,
        text:`${what} dans votre espace personnel Planificator. Connectez-vous pour ${count>1?"les":"le"} consulter : ${url}\nCe message ne contient aucune pièce jointe.`,
      },{idempotencyKey})
      if(result.error||!result.data?.id)throw new Error("MAIL_UNCONFIRMED")
    },
  })
}
