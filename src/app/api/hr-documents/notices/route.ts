import { assertMutationOrigin } from "@/lib/http/request-origin"
import { hrIdentity,hrOperator } from "@/lib/hr-documents/runtime"
import { dispatchGroupedHrNotices } from "@/lib/hr-documents/mail-runtime"
import { groupedNoticeSchema } from "@/lib/hr-documents/domain"
import { boundedJson,hrHttp,hrJson } from "@/lib/hr-documents/http"
export const dynamic="force-dynamic"
/** Documents publiés ensemble (notify:false à la publication) : un seul e-mail par salarié. */
export async function POST(request:Request){return hrHttp(async()=>{
  const identity=await hrIdentity();assertMutationOrigin(request);await hrOperator(identity,"PUBLISH")
  const {documentIds}=groupedNoticeSchema.parse(await boundedJson(request))
  return hrJson({notification:await dispatchGroupedHrNotices(identity,documentIds)})
})}
