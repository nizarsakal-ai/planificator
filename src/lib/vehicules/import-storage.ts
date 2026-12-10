import { readImportBoundedBody } from "./import-bounded-body"
import { v2 as cloudinary } from "cloudinary"
import { createHash, randomUUID } from "node:crypto"
import { MileageDomainError } from "./mileage-domain"
import { ensureCloudinaryConfigured } from "./cloudinary-config"
import {
  getFileStorageProvider,
  getObjectStorage,
  isObjectStorageNotConfigured,
  parseObjectStorageRef,
  toObjectStorageRef,
  type ObjectStorage,
} from "@/lib/storage/object-storage"
/** Triplet CLOUDINARY_* ou CLOUDINARY_URL (même règle que l'adaptateur documents) ; 503 sinon, avant tout octet. */
function configure(){ensureCloudinaryConfigured("SOURCE_STORAGE_NOT_CONFIGURED")}
const SOURCE_ID=/^vehicle-imports\/[a-f0-9]{24}\/[a-f0-9]{24}\/[a-z0-9-]{36}$/
const MAX_SOURCE_BYTES=4*1024*1024
function objectStorage(storage:()=>ObjectStorage):ObjectStorage{try{return storage()}catch(error){if(isObjectStorageNotConfigured(error))throw new MileageDomainError("SOURCE_STORAGE_NOT_CONFIGURED",503);throw error}}
function sourceId(companyId:string,truckId:string){const opaque=(v:string)=>createHash("sha256").update(v).digest("hex").slice(0,24);return `vehicle-imports/${opaque(companyId)}/${opaque(truckId)}/${randomUUID()}`}

/**
 * Enregistre la source d'un import d'adresses. Fournisseur selon FILE_STORAGE_PROVIDER :
 * Cloudinary (défaut) → identifiant `vehicle-imports/…` ; OVH → `ovh-s3:vehicle-imports/…` (même forme de clé).
 */
export async function storeImportSource(bytes:Buffer,companyId:string,truckId:string,storage:()=>ObjectStorage=getObjectStorage){
 if(getFileStorageProvider()==="ovh"){const store=objectStorage(storage);const id=sourceId(companyId,truckId);let created:boolean;try{({created}=await store.put(id,bytes,{contentType:"application/octet-stream",ifNoneMatch:true}))}catch{throw new MileageDomainError("SOURCE_STORAGE_FAILED",503)}if(!created)throw new MileageDomainError("SOURCE_STORAGE_FAILED",503);return toObjectStorageRef(id)}
 configure();const id=sourceId(companyId,truckId);await new Promise<void>((resolve,reject)=>{cloudinary.uploader.upload_stream({public_id:id,resource_type:"raw",type:"authenticated",overwrite:false,timeout:10000},(e,r)=>e||!r?reject(new MileageDomainError("SOURCE_STORAGE_FAILED",503)):resolve()).end(bytes)});return id}

/** Lit la source chez le fournisseur indiqué par l'identifiant enregistré (les sources Cloudinary restent lisibles). */
export async function readImportSource(id:string,fetchFn:typeof fetch=fetch,storage:()=>ObjectStorage=getObjectStorage){
 const key=parseObjectStorageRef(id)
 if(key){if(!SOURCE_ID.test(key))throw new MileageDomainError("SOURCE_UNAVAILABLE",503);let object;try{object=await objectStorage(storage).get(key)}catch(error){if(error instanceof MileageDomainError)throw error;throw new MileageDomainError("SOURCE_UNAVAILABLE",503)}if(!object)throw new MileageDomainError("SOURCE_UNAVAILABLE",503);if(object.body.byteLength>MAX_SOURCE_BYTES)throw new MileageDomainError("SOURCE_SIZE_LIMIT",502);return Buffer.from(object.body)}
 configure();if(!SOURCE_ID.test(id))throw new MileageDomainError("SOURCE_UNAVAILABLE",503);const url=cloudinary.utils.private_download_url(id,"",{resource_type:"raw",type:"authenticated",expires_at:Math.floor(Date.now()/1000)+300,attachment:false});const res=await fetchFn(url,{cache:"no-store",redirect:"error",signal:AbortSignal.timeout(10000)});if(!res.ok)throw new MileageDomainError("SOURCE_UNAVAILABLE",503);return readImportBoundedBody(res,{decodedContent:true,maxBytes:MAX_SOURCE_BYTES,timeoutMs:10000,limitCode:"SOURCE_SIZE_LIMIT",invalidStatus:502})}

/** Supprime une source (idempotent). Identifiants « pending/… » ou inconnus : rien à faire. */
export async function deleteImportSource(id:string,storage:()=>ObjectStorage=getObjectStorage){
 const key=parseObjectStorageRef(id)
 if(key){if(!SOURCE_ID.test(key))return;await objectStorage(storage).delete(key);return}
 if(!SOURCE_ID.test(id))return
 configure();const result=await cloudinary.uploader.destroy(id,{resource_type:"raw",type:"authenticated"});if(result?.result!=="ok"&&result?.result!=="not found")throw new MileageDomainError("SOURCE_STORAGE_FAILED",503)}
