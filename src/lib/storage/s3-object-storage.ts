/**
 * Implémentation S3 (OVH Object Storage, conteneur PRIVÉ) du contrat `ObjectStorage`.
 * Adresse de type chemin (`forcePathStyle`) : https://s3.<région>.io.cloud.ovh.net/<conteneur>/<clé>.
 * Aucune URL signée ni clé d'accès n'est journalisée.
 */
import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3"
import { getSignedUrl } from "@aws-sdk/s3-request-presigner"
import type {
  ObjectStorage,
  ObjectStorageConfig,
  ObjectStorageHead,
  ObjectStorageObject,
  ObjectStoragePutOptions,
} from "./object-storage"

type S3Failure = { name?: string; Code?: string; $metadata?: { httpStatusCode?: number } }

function statusOf(error: unknown): number | undefined {
  return (error as S3Failure | null)?.$metadata?.httpStatusCode
}

function isNotFound(error: unknown): boolean {
  const e = error as S3Failure | null
  return statusOf(error) === 404 || e?.name === "NoSuchKey" || e?.name === "NotFound" || e?.Code === "NoSuchKey"
}

function isPreconditionFailed(error: unknown): boolean {
  const e = error as S3Failure | null
  return statusOf(error) === 412 || e?.name === "PreconditionFailed" || e?.Code === "PreconditionFailed"
}

function failure(operation: string, error: unknown): Error {
  // Journal sans URL ni secret : opération, nom d'erreur et code HTTP seulement.
  console.error("[storage][ovh-s3] operation failed", {
    operation,
    name: (error as S3Failure | null)?.name ?? null,
    httpStatus: statusOf(error) ?? null,
  })
  return new Error("OBJECT_STORAGE_FAILED")
}

export class S3ObjectStorage implements ObjectStorage {
  private readonly client: S3Client
  private readonly bucket: string

  constructor(config: ObjectStorageConfig, client?: S3Client) {
    this.bucket = config.bucket
    this.client = client ?? new S3Client({
      endpoint: config.endpoint,
      region: config.region,
      forcePathStyle: true,
      credentials: { accessKeyId: config.accessKeyId, secretAccessKey: config.secretAccessKey },
      // Fournisseurs compatibles S3 : sommes de contrôle seulement quand l'opération l'exige.
      requestChecksumCalculation: "WHEN_REQUIRED",
      responseChecksumValidation: "WHEN_REQUIRED",
    })
  }

  async put(key: string, body: Uint8Array, options: ObjectStoragePutOptions = {}): Promise<{ created: boolean }> {
    try {
      await this.client.send(new PutObjectCommand({
        Bucket: this.bucket,
        Key: key,
        Body: body,
        ContentLength: body.byteLength,
        ContentType: options.contentType ?? "application/octet-stream",
        ...(options.ifNoneMatch ? { IfNoneMatch: "*" } : {}),
      }))
      return { created: true }
    } catch (error) {
      if (options.ifNoneMatch && isPreconditionFailed(error)) return { created: false }
      throw failure("put", error)
    }
  }

  async get(key: string): Promise<ObjectStorageObject | null> {
    try {
      const result = await this.client.send(new GetObjectCommand({ Bucket: this.bucket, Key: key }))
      if (!result.Body) return null
      const body = await result.Body.transformToByteArray()
      return { body, contentType: result.ContentType ?? null, contentLength: body.byteLength }
    } catch (error) {
      if (isNotFound(error)) return null
      throw failure("get", error)
    }
  }

  async head(key: string): Promise<ObjectStorageHead | null> {
    try {
      const result = await this.client.send(new HeadObjectCommand({ Bucket: this.bucket, Key: key }))
      return { contentType: result.ContentType ?? null, contentLength: result.ContentLength ?? null }
    } catch (error) {
      if (isNotFound(error)) return null
      throw failure("head", error)
    }
  }

  async delete(key: string): Promise<void> {
    try {
      await this.client.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: key }))
    } catch (error) {
      if (isNotFound(error)) return
      throw failure("delete", error)
    }
  }

  async signedGetUrl(key: string, expiresInSeconds: number): Promise<string> {
    const expiresIn = Math.max(1, Math.min(Math.floor(expiresInSeconds), 3600))
    try {
      return await getSignedUrl(this.client, new GetObjectCommand({ Bucket: this.bucket, Key: key }), { expiresIn })
    } catch (error) {
      throw failure("sign", error)
    }
  }
}
