import { assertMutationOrigin } from "@/lib/http/request-origin"
import { hrIdentity,hrOperator,hrService } from "@/lib/hr-documents/runtime"
import { orphanSchema } from "@/lib/hr-documents/domain"
import { boundedJson,hrHttp,hrJson } from "@/lib/hr-documents/http"
export const runtime="nodejs"
export const dynamic="force-dynamic"
/** Fichiers restés chez OVH sans fiche : effacement, réservé aux habilités CONFIGURE. */
export async function POST(request:Request){return hrHttp(async()=>{
  const identity=await hrIdentity();assertMutationOrigin(request);await hrOperator(identity,"CONFIGURE")
  const {fileIds}=orphanSchema.parse(await boundedJson(request))
  return hrJson(await hrService().eraseOrphans(identity,fileIds))
})}
