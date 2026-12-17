import { PrismaClient } from "@prisma/client"
import { auth } from "@/auth"
import { MODULE_DOCUMENTS_RH } from "@/lib/access/module-catalog"
import { hasModuleGrant } from "@/lib/access/module-grants"
import { serverlessDatasources } from "@/lib/database-url"
import { resolveHrDriveAccess } from "./drive-access"
import { capabilitiesFor, HrError, requireCapability, type Identity,type Capability } from "./domain"
import { GooglePrivateDrive } from "./drive"
import bcrypt from "bcryptjs"
import { PrismaHrRepository } from "./repository"
import { externalRecognizer } from "./recognition/external"
import { readDocument } from "./recognition/ocr"
import { HrDocumentsService } from "./service"
import { OVH_HR_STORE, OvhPrivateDrive } from "./ovh-drive"
import { getObjectStorage } from "@/lib/storage/object-storage"

export function hrDocumentsEnabled(env:NodeJS.ProcessEnv=process.env){return env.HR_DOCUMENTS_ENABLED==="true"}
export function hrEmployeePortalEnabled(env:NodeJS.ProcessEnv=process.env){return env.HR_DOCUMENT_EMPLOYEE_PORTAL_ENABLED==="true"}
// A separate singleton explicitly disables SQL logging (the legacy development client logs query parameters).
const holder=globalThis as unknown as {hrDocumentsDb?:PrismaClient}
export function hrDb(){return holder.hrDocumentsDb??=(new PrismaClient({...serverlessDatasources(),log:[]}))}
export async function hrIdentity():Promise<Identity>{
  if(!hrDocumentsEnabled())throw new HrError("DISABLED",404)
  const user=(await auth())?.user
  if(!user?.id||!user.companyId)throw new HrError("FORBIDDEN",403)
  const identity={userId:user.id,companyId:user.companyId}
  if(!hrEmployeePortalEnabled()&&!capabilitiesFor(process.env.HR_DOCUMENT_OPERATORS,identity).length
    &&!await hasModuleGrant(hrDb(),identity.userId,identity.companyId,[MODULE_DOCUMENTS_RH]))throw new HrError("DISABLED",404)
  return identity
}
export async function hrOperator(identity:Identity,capability:Capability){
  return new PrismaHrRepository(hrDb()).run(identity,async(_,actor)=>{
    requireCapability(actor,capability)
    if(capability!=="CONFIGURE")requireCapability(actor,"READ")
  })
}
export function hrService(){
  const db=hrDb()
  return new HrDocumentsService(new PrismaHrRepository(db),async(companyId)=>{
    // Coffre passé chez OVH : plus aucune dépendance au Google Drive (18/12/2026).
    const store=await db.hrDocumentStore.findUnique({where:{companyId},select:{accountEmail:true}})
    if(store?.accountEmail===OVH_HR_STORE)return {drive:new OvhPrivateDrive(getObjectStorage()),generation:OVH_HR_STORE,accountEmail:OVH_HR_STORE}
    const access=await resolveHrDriveAccess(db,companyId)
    return {drive:new GooglePrivateDrive(access.token,access.accountEmail),generation:access.generation,accountEmail:access.accountEmail}
  },undefined,
  // PLV2-DOC-RH-002 : lecture locale seulement (couche texte PDF, sinon OCR Tesseract local) ; rien ne sort du serveur.
  (bytes,kind)=>readDocument(bytes,kind),
  externalRecognizer(),
  (secret)=>bcrypt.hash(secret,12))
}
