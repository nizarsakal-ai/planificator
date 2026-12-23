import { assertMutationOrigin } from "@/lib/http/request-origin"
import { hrIdentity,hrOperator,hrService } from "@/lib/hr-documents/runtime"
import { deleteSchema } from "@/lib/hr-documents/domain"
import { boundedJson,hrHttp,hrJson } from "@/lib/hr-documents/http"
export const runtime="nodejs"
export const dynamic="force-dynamic"
/** Suppression définitive d’un document jamais publié : fichier et fiche. */
export async function POST(request:Request,{params}:{params:Promise<{id:string}>}){return hrHttp(async()=>{
  const identity=await hrIdentity();assertMutationOrigin(request);await hrOperator(identity,"PUBLISH")
  const {expectedVersion}=deleteSchema.parse(await boundedJson(request))
  return hrJson(await hrService().remove(identity,(await params).id,expectedVersion))
})}
