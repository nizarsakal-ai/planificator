import { digest,HrError,requireCapability,type Identity } from "./domain"
import type { Repository } from "./service"

export type NoticeTransport=(input:{to:string;url:string;idempotencyKey:string})=>Promise<void>
/** Explicit opt-in. No email content, recipient or provider exception is logged. */
export async function deliverNotice(repo:Repository,identity:Identity,documentId:string,options:{enabled:boolean;appUrl:string;send:NoticeTransport;clock?:()=>Date}) {
  if(!options.enabled)return "DISABLED"
  const now=(options.clock??(()=>new Date()))()
  const origin=new URL(options.appUrl)
  if(origin.protocol!=="https:"||origin.username||origin.password)throw new HrError("STORAGE_NOT_READY",409,"url_notification_invalide")
  const claim=await repo.run(identity,async(tx,a)=>{
    requireCapability(a,"PUBLISH");requireCapability(a,"READ")
    const doc=await tx.find(a.companyId,documentId),notice=await tx.notice(a.companyId,documentId)
    if(!doc||doc.status!=="PUBLISHED"||!notice||notice.publishedVersion!==doc.version)throw new HrError("NOT_FOUND",404)
    const employee=await tx.employee(a.companyId,doc.employeeId)
    if(!employee?.email||employee.userId!==notice.userId)throw new HrError("NOT_FOUND",404)
    if(notice.status==="SENT")return {done:true as const}
    // A lost provider acknowledgement must not cause a blind send outside its 24h idempotency window.
    if(notice.attemptAt && now.getTime()-notice.attemptAt.getTime()>23*3600_000){await tx.saveNotice({...notice,status:"UNKNOWN"},notice.status);return {done:true as const,unknown:true}}
    if(notice.status==="UNKNOWN")return {done:true as const,unknown:true}
    if(notice.status==="PROCESSING")return {done:true as const,busy:true}
    const firstAttempt=notice.attemptAt??now
    await tx.saveNotice({...notice,status:"PROCESSING",attemptAt:firstAttempt},"PENDING")
    return {done:false as const,notice:{...notice,attemptAt:firstAttempt},email:employee.email}
  })
  if(claim.done)return "unknown" in claim?"UNKNOWN":"busy" in claim?"PROCESSING":"SENT"
  try{
    await options.send({to:claim.email,url:new URL("/mes-documents",origin.origin).toString(),idempotencyKey:`hr-document-${digest(claim.notice.id)}`})
  }catch{
    // Ambiguous failure: stop automatic retries, preserve the decision and require reconciliation.
    await repo.run(identity,async(tx,a)=>{
      requireCapability(a,"PUBLISH")
      const current=await tx.noticeById(a.companyId,claim.notice.id,claim.notice.publishedVersion)
      if(current?.status==="PROCESSING")await tx.saveNotice({...current,status:"UNKNOWN"},"PROCESSING")
    })
    return "UNKNOWN"
  }
  await repo.run(identity,async(tx,a)=>{
    requireCapability(a,"PUBLISH")
    const current=await tx.noticeById(a.companyId,claim.notice.id,claim.notice.publishedVersion)
    if(current?.status==="PROCESSING")await tx.saveNotice({...current,status:"SENT",sentAt:now},"PROCESSING")
  })
  return "SENT"
}

export type GroupedTransport=(input:{to:string;url:string;count:number;idempotencyKey:string})=>Promise<void>
export type GroupedOutcome={status:"DISABLED"|"DONE";emails:number;unknown:number;documents:number}
/**
 * Plusieurs documents publiés ensemble : UN e-mail par salarié au lieu d'un par document. Mêmes garanties que l'envoi unitaire :
 * chaque avis est réservé avant l'envoi (jamais deux e-mails pour le même document), un échec ambigu passe en « UNKNOWN » sans
 * nouvel essai, et un avis déjà traité est ignoré.
 */
export async function deliverGroupedNotices(repo:Repository,identity:Identity,documentIds:readonly string[],options:{enabled:boolean;appUrl:string;send:GroupedTransport;clock?:()=>Date}):Promise<GroupedOutcome> {
  if(!options.enabled)return {status:"DISABLED",emails:0,unknown:0,documents:0}
  const now=(options.clock??(()=>new Date()))()
  const origin=new URL(options.appUrl)
  if(origin.protocol!=="https:"||origin.username||origin.password)throw new HrError("STORAGE_NOT_READY",409,"url_notification_invalide")
  const groups=await repo.run(identity,async(tx,a)=>{
    requireCapability(a,"PUBLISH");requireCapability(a,"READ")
    const out=new Map<string,{email:string;notices:{id:string;publishedVersion:number}[]}>()
    for(const documentId of new Set(documentIds)){
      const doc=await tx.find(a.companyId,documentId),notice=await tx.notice(a.companyId,documentId)
      if(!doc||doc.status!=="PUBLISHED"||!notice||notice.publishedVersion!==doc.version)throw new HrError("NOT_FOUND",404)
      // Seul un avis jamais tenté est groupé : les autres sont déjà partis, en cours, ou à rapprocher à la main.
      if(notice.status!=="PENDING"||notice.attemptAt)continue
      const employee=await tx.employee(a.companyId,doc.employeeId)
      if(!employee?.email||employee.userId!==notice.userId)continue
      await tx.saveNotice({...notice,status:"PROCESSING",attemptAt:now},"PENDING")
      const group=out.get(notice.userId)??{email:employee.email,notices:[]}
      group.notices.push({id:notice.id,publishedVersion:notice.publishedVersion});out.set(notice.userId,group)
    }
    return [...out.values()]
  })
  const outcome:GroupedOutcome={status:"DONE",emails:0,unknown:0,documents:0}
  for(const group of groups){
    let sent=true
    try{
      await options.send({to:group.email,url:new URL("/mes-documents",origin.origin).toString(),count:group.notices.length,
        idempotencyKey:`hr-documents-${digest(group.notices.map(n=>n.id).sort().join())}`})
    }catch{sent=false}
    await repo.run(identity,async(tx,a)=>{
      requireCapability(a,"PUBLISH")
      for(const n of group.notices){
        const current=await tx.noticeById(a.companyId,n.id,n.publishedVersion)
        if(current?.status==="PROCESSING")await tx.saveNotice(sent?{...current,status:"SENT",sentAt:now}:{...current,status:"UNKNOWN"},"PROCESSING")
      }
    })
    if(sent){outcome.emails++;outcome.documents+=group.notices.length}else outcome.unknown++
  }
  return outcome
}
