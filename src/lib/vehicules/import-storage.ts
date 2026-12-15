import { createHash, randomUUID } from "node:crypto"
import { MileageDomainError } from "./mileage-domain"
import {
  getObjectStorage,
  isObjectStorageNotConfigured,
  parseObjectStorageRef,
  toObjectStorageRef,
  type ObjectStorage,
} from "@/lib/storage/object-storage"
const SOURCE_ID=/^vehicle-imports\/[a-f0-9]{24}\/[a-f0-9]{24}\/[a-z0-9-]{36}$/
const MAX_SOURCE_BYTES=4*1024*1024
function objectStorage(storage:()=>ObjectStorage):ObjectStorage{try{return storage()}catch(error){if(isObjectStorageNotConfigured(error))throw new MileageDomainError("SOURCE_STORAGE_NOT_CONFIGURED",503);throw error}}
function sourceId(companyId:string,truckId:string){const opaque=(v:string)=>createHash("sha256").update(v).digest("hex").slice(0,24);return `vehicle-imports/${opaque(companyId)}/${opaque(truckId)}/${randomUUID()}`}

/** Enregistre la source d'un import d'adresses chez OVH ; identifiant enregistré : `ovh-s3:vehicle-imports/…`. */
export async function storeImportSource(bytes:Buffer,companyId:string,truckId:string,storage:()=>ObjectStorage=getObjectStorage){
 const store=objectStorage(storage);const id=sourceId(companyId,truckId);let created:boolean;try{({created}=await store.put(id,bytes,{contentType:"application/octet-stream",ifNoneMatch:true}))}catch{throw new MileageDomainError("SOURCE_STORAGE_FAILED",503)}if(!created)throw new MileageDomainError("SOURCE_STORAGE_FAILED",503);return toObjectStorageRef(id)}

/** Lit la source chez OVH. Un identifiant d'un ancien hébergement (sans préfixe `ovh-s3:`) : fichier indisponible (410). */
export async function readImportSource(id:string,storage:()=>ObjectStorage=getObjectStorage){
 const key=parseObjectStorageRef(id)
 if(!key)throw new MileageDomainError("SOURCE_UNAVAILABLE",410)
 if(!SOURCE_ID.test(key))throw new MileageDomainError("SOURCE_UNAVAILABLE",503);let object;try{object=await objectStorage(storage).get(key)}catch(error){if(error instanceof MileageDomainError)throw error;throw new MileageDomainError("SOURCE_UNAVAILABLE",503)}if(!object)throw new MileageDomainError("SOURCE_UNAVAILABLE",503);if(object.body.byteLength>MAX_SOURCE_BYTES)throw new MileageDomainError("SOURCE_SIZE_LIMIT",502);return Buffer.from(object.body)}

/** Supprime une source (idempotent). Identifiants « pending/… » ou inconnus : rien à faire. */
export async function deleteImportSource(id:string,storage:()=>ObjectStorage=getObjectStorage){
 const key=parseObjectStorageRef(id)
 if(!key||!SOURCE_ID.test(key))return
 await objectStorage(storage).delete(key)}
