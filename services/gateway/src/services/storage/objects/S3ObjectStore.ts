import { DeleteObjectCommand, GetObjectCommand, HeadObjectCommand, ListObjectsV2Command, PutObjectCommand } from '@aws-sdk/client-s3';
import type { ListedObject } from './mediaBucketSweep';
import { Readable } from 'node:stream';
import { assertSafeStorageKey, isSafeStorageKey, type ByteRange, type MediaObjectStore, type ObjectBody, type StoredObjectHead } from './MediaObjectStore';

/** Ce que ce magasin demande d'un client S3 : `send`. Le vrai `S3Client` le satisfait, un double aussi. */
export type S3Like = { send(command: unknown, options?: { readonly requestTimeout?: number }): Promise<unknown> };

const PUT_BASE_TIMEOUT_MS = 30_000;
const PUT_SLOWEST_BYTES_PER_SECOND = 512 * 1024;

/** Le délai d'une requête couvre l'envoi du corps : un dépôt reçoit celui de sa taille, au débit le plus lent admis. */
const putTimeoutMs = (size: number): number => PUT_BASE_TIMEOUT_MS + Math.ceil(size / PUT_SLOWEST_BYTES_PER_SECOND) * 1_000;

type HeadOutput = { ContentLength?: number; ETag?: string; LastModified?: Date; ContentType?: string; Metadata?: Record<string, string> };

const SOURCE_MTIME = 'source-mtime';

function sourceModifiedOf(metadata: Record<string, string> | undefined): Date | null {
  const millis = Number(metadata?.[SOURCE_MTIME]);
  return Number.isFinite(millis) && millis > 0 ? new Date(millis) : null;
}
type GetOutput = { Body?: unknown };
type ListOutput = { Contents?: ReadonlyArray<{ Key?: string; LastModified?: Date; Size?: number }>; IsTruncated?: boolean; NextContinuationToken?: string };

const isNotFound = (error: unknown): boolean => {
  const candidate = error as { name?: string; $metadata?: { httpStatusCode?: number } } | null;
  return candidate?.$metadata?.httpStatusCode === 404 || candidate?.name === 'NotFound' || candidate?.name === 'NoSuchKey';
};

/**
 * Un seau S3 vu comme un stockage d'objets (#11267) — MinIO en staging, R2 ou
 * S3 plus tard (même API). Aucune ACL n'est posée : le seau reste PRIVÉ, et les
 * clients ne lisent ses octets que par la passerelle.
 */
export class S3ObjectStore implements MediaObjectStore {
  private readonly client: S3Like;
  private readonly bucket: string;

  constructor(options: { readonly client: S3Like; readonly bucket: string }) {
    this.client = options.client;
    this.bucket = options.bucket;
  }

  async head(key: string): Promise<StoredObjectHead | null> {
    if (!isSafeStorageKey(key)) return null;
    try {
      const output = (await this.client.send(new HeadObjectCommand({ Bucket: this.bucket, Key: key }))) as HeadOutput;
      return {
        size: output.ContentLength ?? 0,
        etag: output.ETag ?? '""',
        lastModified: output.LastModified ?? null,
        contentType: output.ContentType ?? null,
        sourceModified: sourceModifiedOf(output.Metadata),
      };
    } catch (error) {
      if (isNotFound(error)) return null;
      throw error;
    }
  }

  async read(key: string, range?: ByteRange): Promise<Readable | null> {
    if (!isSafeStorageKey(key)) return null;
    try {
      const output = (await this.client.send(
        new GetObjectCommand({ Bucket: this.bucket, Key: key, ...(range === undefined ? {} : { Range: `bytes=${range.start}-${range.end}` }) }),
      )) as GetOutput;
      return output.Body instanceof Readable ? output.Body : null;
    } catch (error) {
      if (isNotFound(error)) return null;
      throw error;
    }
  }

  async write(key: string, object: ObjectBody): Promise<void> {
    assertSafeStorageKey(key);
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: key,
        Body: object.body,
        ContentLength: object.size,
        ...(object.contentType === undefined ? {} : { ContentType: object.contentType }),
        ...(object.sourceModified === undefined ? {} : { Metadata: { [SOURCE_MTIME]: String(object.sourceModified.getTime()) } }),
      }),
      { requestTimeout: putTimeoutMs(object.size) },
    );
  }

  async remove(key: string): Promise<void> {
    if (!isSafeStorageKey(key)) return;
    await this.client.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: key }));
  }

  /** Les clés du seau, page après page, dans leur ordre — pour les balayages : toutes, ou celles d'un préfixe, après une clé donnée. */
  async *list({ prefix, after }: { readonly prefix?: string; readonly after?: string } = {}): AsyncIterable<ListedObject> {
    let token: string | undefined;
    do {
      const output = (await this.client.send(
        new ListObjectsV2Command({
          Bucket: this.bucket,
          ...(prefix === undefined ? {} : { Prefix: prefix }),
          ...(after === undefined ? {} : { StartAfter: after }),
          ...(token === undefined ? {} : { ContinuationToken: token }),
        }),
      )) as ListOutput;
      for (const entry of output.Contents ?? []) {
        if (typeof entry.Key === 'string') yield { key: entry.Key, lastModified: entry.LastModified ?? null, ...(entry.Size === undefined ? {} : { size: entry.Size }) };
      }
      token = output.IsTruncated === true ? output.NextContinuationToken : undefined;
    } while (token !== undefined);
  }
}
