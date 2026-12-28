/**
 * Où dorment les parts du Kernel (#26615) : le disque, et le seau quand il y en
 * a un. Chacun se parcourt pour lui-même, élément par élément, dans l'ordre de
 * leur clé : on peut s'arrêter à l'un et reprendre au suivant.
 *
 * Ne se voit que ce qui a la forme `kernel/<coffre>/<élément>/<n>` ; rien d'autre
 * ne peut donc être compté, ni effacé. Une lecture impossible lève : elle ne passe
 * jamais pour un dossier vide.
 */
import type { Dirent } from 'node:fs';
import { readdir, stat } from 'node:fs/promises';
import path from 'node:path';
import type { LocalObjectStore } from '../storage/objects/LocalObjectStore';
import type { ListedObject } from '../storage/objects/mediaBucketSweep';
import type { MediaObjectStores } from '../storage/objects/mediaObjectStoreFactory';
import type { S3ObjectStore } from '../storage/objects/S3ObjectStore';
import { kernelStorageKey } from './kernel-deposit-store';

const ROOT = 'kernel';
const ID = /^[0-9a-f]{24}$/;
const PART = /^(0|[1-9]\d*)$/;
const PART_KEY = /^kernel\/([0-9a-f]{24})\/([0-9a-f]{24})\/(?:0|[1-9]\d*)$/;

/** Un élément tel que le support le garde ; `key` est le `storageKey` de sa ligne, si elle existe encore. */
export type StoredKernelItem = { readonly key: string; readonly vaultId: string; readonly itemId: string; readonly files: readonly ListedObject[] };

export type KernelShelf = {
  readonly name: 'disk' | 'bucket';
  /** Tous les éléments, ou ceux qui suivent `after`. Sur le disque, un élément effacé laisse un dossier vide, rendu lui aussi. */
  itemsAfter(after: string | null): AsyncIterable<StoredKernelItem>;
  remove(key: string): Promise<void>;
};

const isMissing = (error: unknown): boolean => (error as { code?: unknown } | null)?.code === 'ENOENT';

/** Un dossier disparu entre-temps n'a plus rien ; toute autre erreur est une panne. */
async function entriesOf(directory: string): Promise<readonly Dirent[]> {
  try {
    return await readdir(directory, { withFileTypes: true });
  } catch (error) {
    if (isMissing(error)) return [];
    throw error;
  }
}

const idsIn = async (directory: string): Promise<readonly string[]> =>
  (await entriesOf(directory)).filter((entry) => entry.isDirectory() && ID.test(entry.name)).map(({ name }) => name).sort();

async function partsIn(directory: string, key: string): Promise<readonly ListedObject[]> {
  const names = (await entriesOf(directory)).filter((entry) => entry.isFile() && PART.test(entry.name)).map(({ name }) => name);
  const parts = await Promise.all(names.map(async (name): Promise<ListedObject | null> => {
    try {
      const { size, mtime } = await stat(path.join(directory, name));
      return { key: `${key}/${name}`, lastModified: mtime, size };
    } catch (error) {
      if (isMissing(error)) return null;
      throw error;
    }
  }));
  return parts.filter((part): part is ListedObject => part !== null);
}

export function diskShelf(local: Pick<LocalObjectStore, 'pathOf' | 'remove'>): KernelShelf {
  return {
    name: 'disk',
    remove: (key) => local.remove(key),
    async *itemsAfter(after) {
      const root = local.pathOf(ROOT);
      if (root === null) return;
      const [, lastVault = '', lastItem = ''] = after?.split('/') ?? [];
      for (const vaultId of await idsIn(root)) {
        if (vaultId < lastVault) continue;
        for (const itemId of await idsIn(path.join(root, vaultId))) {
          if (vaultId === lastVault && itemId <= lastItem) continue;
          const key = kernelStorageKey(vaultId, itemId);
          yield { key, vaultId, itemId, files: await partsIn(path.join(root, vaultId, itemId), key) };
        }
      }
    },
  };
}

export function bucketShelf(bucket: Pick<S3ObjectStore, 'list' | 'remove'>): KernelShelf {
  return {
    name: 'bucket',
    remove: (key) => bucket.remove(key),
    async *itemsAfter(after) {
      let current: (StoredKernelItem & { readonly files: ListedObject[] }) | null = null;
      // « 0 » suit « / » : `<élément>0` vient après toutes ses parts, et avant l'élément suivant.
      for await (const part of bucket.list({ prefix: `${ROOT}/`, ...(after === null ? {} : { after: `${after}0` }) })) {
        const [, vaultId, itemId] = PART_KEY.exec(part.key) ?? [];
        if (vaultId === undefined || itemId === undefined) continue;
        const key = kernelStorageKey(vaultId, itemId);
        if (current !== null && current.key !== key) {
          yield current;
          current = null;
        }
        current ??= { key, vaultId, itemId, files: [] };
        current.files.push(part);
      }
      if (current !== null) yield current;
    },
  };
}

export const kernelShelves = ({ local, mirror }: Pick<MediaObjectStores, 'local' | 'mirror'>): readonly KernelShelf[] =>
  [diskShelf(local), ...(mirror === null ? [] : [bucketShelf(mirror)])];
