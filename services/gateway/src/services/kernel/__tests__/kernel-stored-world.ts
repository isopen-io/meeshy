/** Un disque et un seau où ranger des parts du Kernel, pour les témoins du balayage (#26615). */
import { mkdtemp, rm, utimes } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { DeleteObjectCommand, ListObjectsV2Command, PutObjectCommand } from '@aws-sdk/client-s3';
import { LocalObjectStore } from '../../storage/objects/LocalObjectStore';
import { S3ObjectStore, type S3Like } from '../../storage/objects/S3ObjectStore';
import { bucketShelf, diskShelf, type KernelShelf } from '../kernel-shelves';

export const hex = (n: number) => n.toString(16).padStart(24, '0');
export const VAULT = hex(0xa);
export const partKey = (item: string, n = 0, vault = VAULT) => `kernel/${vault}/${item}/${n}`;

export async function diskWorld() {
  const root = await mkdtemp(path.join(os.tmpdir(), 'meeshy-kernel-'));
  const store = new LocalObjectStore(root);
  const put = async (key: string, { bytes = 'chiffre', at }: { readonly bytes?: string; readonly at?: Date } = {}) => {
    await store.write(key, { body: Buffer.from(bytes), size: bytes.length });
    if (at) await utimes(path.join(root, key), at, at);
  };
  const has = async (key: string) => (await store.head(key)) !== null;
  return { root, store, shelf: diskShelf(store), put, has, dispose: () => rm(root, { recursive: true, force: true }) };
}

/** Un seau qui liste comme S3 : par ordre de clé, par préfixe, `StartAfter` exclu, par pages. */
export function bucketWorld({ pageSize = 2 } = {}) {
  const objects = new Map<string, { readonly size: number; readonly at: Date | undefined }>();
  const asked: Array<Record<string, unknown>> = [];
  const client: S3Like = {
    async send(command) {
      if (command instanceof ListObjectsV2Command) {
        const { Prefix = '', StartAfter = '', ContinuationToken } = command.input;
        asked.push({ ...command.input });
        const from = ContinuationToken ?? StartAfter;
        const keys = [...objects.keys()].filter((key) => key.startsWith(Prefix) && key > from).sort();
        const page = keys.slice(0, pageSize);
        const more = keys.length > page.length;
        return { Contents: page.map((Key) => ({ Key, LastModified: objects.get(Key)!.at, Size: objects.get(Key)!.size })), IsTruncated: more, NextContinuationToken: more ? page[page.length - 1] : undefined };
      }
      if (command instanceof DeleteObjectCommand) return void objects.delete(command.input.Key!);
      if (command instanceof PutObjectCommand) return void objects.set(command.input.Key!, { size: command.input.ContentLength ?? 0, at: new Date() });
      throw new Error('commande inattendue');
    },
  };
  const store = new S3ObjectStore({ client, bucket: 'medias' });
  const put = (key: string, { size = 7, at }: { readonly size?: number; readonly at?: Date } = {}) => void objects.set(key, { size, at });
  return { store, shelf: bucketShelf(store), put, objects, asked };
}

export async function listed(shelf: KernelShelf, after: string | null = null) {
  const items = [];
  for await (const item of shelf.itemsAfter(after)) items.push(item);
  return items;
}
