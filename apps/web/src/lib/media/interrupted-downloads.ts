import { sessionStore, type SessionStoreApi } from '@/lib/api/session';
import { dropSavedRows, savedRowsTransaction } from '@/lib/gallery/saved-registry';

/**
 * LES TÉLÉCHARGEMENTS INTERROMPUS (#26838) — jumeau de `PartialDownloadShelf`
 * (iOS) et de `PartialDownloads` (Android). Les octets reçus avant une coupure,
 * une annulation ou la fermeture de l'onglet restent sur l'appareil, sans date
 * limite ; le téléchargement suivant ne demande que la suite.
 *
 * Rangés par COMPTE et par fichier : l'adresse signée change, pas son chemin.
 * Une déconnexion efface ceux du compte (`account-databases.ts`). Sans compte
 * (invité, visiteur), rien n'est lu ni écrit.
 *
 * Meilleur effort : une base refusée ou pleine rend la reprise impossible,
 * jamais le téléchargement.
 */
export const INTERRUPTED_DB_NAME = 'meeshy-interrupted';
export const INTERRUPTED_BUDGET_BYTES = 500 * 1024 * 1024;

export type InterruptedDownload = {
  /** L'`ETag` fort de la version à laquelle ces octets appartiennent. */
  readonly validator: string;
  readonly total: number;
  readonly bytes: number;
  readonly parts: readonly Blob[];
};

export type InterruptedPart = {
  readonly validator: string;
  readonly total: number;
  readonly index: number;
  readonly start: number;
  readonly blob: Blob;
};

export type InterruptedDownloads = {
  readonly read: (url: string) => Promise<InterruptedDownload | null>;
  readonly append: (url: string, part: InterruptedPart) => Promise<void>;
  readonly forget: (url: string) => Promise<void>;
  /** Les plus anciens partent jusqu'à tenir dans le budget ; celui de `url`, qui vient de s'interrompre, reste. */
  readonly trim: (url: string) => Promise<void>;
};

type Head = { readonly validator: string; readonly total: number; readonly bytes: number; readonly count: number; readonly at: number };
type StoredPart = { readonly validator: string; readonly start: number; readonly blob: Blob };

type Place = {
  readonly session?: SessionStoreApi;
  readonly factory?: IDBFactory | undefined;
  readonly now?: () => number;
  readonly budgetBytes?: number;
};

const NOTHING: InterruptedDownloads = {
  read: async () => null,
  append: async () => undefined,
  forget: async () => undefined,
  trim: async () => undefined,
};

const HEAD = '|head';
const PART = '|part|';

const pathOf = (url: string): string => url.split(/[?#]/, 1)[0] ?? url;

/** Une suite qui ne se touche pas, ou de deux versions, ne vaut rien : deux onglets ont pu écrire le même fichier. */
function assembled(head: Head | undefined, parts: readonly (StoredPart | undefined)[]): InterruptedDownload | null {
  if (head === undefined || head.count === 0) return null;
  const { bytes, whole } = parts.reduce<{ readonly bytes: number; readonly whole: boolean }>(
    (acc, part) => ({
      bytes: acc.bytes + (part?.blob.size ?? 0),
      whole: acc.whole && part !== undefined && part.start === acc.bytes && part.validator === head.validator,
    }),
    { bytes: 0, whole: true },
  );
  if (!whole || bytes !== head.bytes || bytes > head.total) return null;
  return { validator: head.validator, total: head.total, bytes, parts: parts.flatMap((part) => (part === undefined ? [] : [part.blob])) };
}

/** Le compte est celui du DÉBUT du téléchargement : parti entre-temps, il ne laisse rien derrière lui. */
export function interruptedDownloads({
  session = sessionStore,
  factory = typeof indexedDB === 'undefined' ? undefined : indexedDB,
  now = Date.now,
  budgetBytes = INTERRUPTED_BUDGET_BYTES,
}: Place = {}): InterruptedDownloads {
  const accountOf = (): string | null => {
    const current = session.getState().session;
    return current.status === 'authenticated' ? current.user.id : null;
  };
  const owner = accountOf();
  if (owner === null || factory === undefined) return NOTHING;

  const place = { factory, database: INTERRUPTED_DB_NAME };
  const keyOf = (url: string): string => `${owner}:${pathOf(url)}`;
  const drop = (key: string): Promise<void> => dropSavedRows(place, (row) => row === `${key}${HEAD}` || row.startsWith(`${key}${PART}`));

  return {
    read: (url) => {
      const parts: IDBRequest<StoredPart | undefined>[] = [];
      return savedRowsTransaction<InterruptedDownload | null>(
        place,
        'readonly',
        (store) => {
          const head: IDBRequest<Head | undefined> = store.get(`${keyOf(url)}${HEAD}`);
          head.onsuccess = () =>
            Array.from({ length: head.result?.count ?? 0 }, (_, index) => parts.push(store.get(`${keyOf(url)}${PART}${index}`)));
          return head;
        },
        (head) => assembled(head.result as Head | undefined, parts.map((part) => part.result)),
        null,
      );
    },
    append: async (url, { validator, total, index, start, blob }) => {
      if (accountOf() !== owner) return;
      const part: StoredPart = { validator, start, blob };
      const head: Head = { validator, total, bytes: start + blob.size, count: index + 1, at: now() };
      await savedRowsTransaction(
        place,
        'readwrite',
        (store) => {
          store.put(part, `${keyOf(url)}${PART}${index}`);
          return store.put(head, `${keyOf(url)}${HEAD}`);
        },
        () => undefined,
        undefined,
      );
    },
    forget: (url) => drop(keyOf(url)),
    trim: async (url) => {
      const heads: { readonly key: string; readonly request: IDBRequest<Head | undefined> }[] = [];
      const kept = await savedRowsTransaction<readonly { readonly key: string; readonly bytes: number; readonly at: number }[]>(
        place,
        'readonly',
        (store) => {
          const keys = store.getAllKeys();
          keys.onsuccess = () =>
            keys.result
              .map(String)
              .filter((key) => key.endsWith(HEAD))
              .forEach((key) => heads.push({ key: key.slice(0, -HEAD.length), request: store.get(key) }));
          return keys;
        },
        () => heads.map(({ key, request }) => ({ key, bytes: request.result?.bytes ?? 0, at: request.result?.at ?? 0 })),
        [],
      );
      const oldestFirst = kept.filter(({ key }) => key !== keyOf(url)).toSorted((a, b) => a.at - b.at);
      const { gone } = oldestFirst.reduce<{ readonly gone: readonly string[]; readonly total: number }>(
        (acc, { key, bytes }) => (acc.total <= budgetBytes ? acc : { gone: [...acc.gone, key], total: acc.total - bytes }),
        { gone: [], total: kept.reduce((sum, { bytes }) => sum + bytes, 0) },
      );
      await Promise.all(gone.map(drop));
    },
  };
}

/** Le compte finit sur l'appareil : ses débuts partent, ceux des autres restent (#8682). */
export const forgetInterruptedOf = (account: string, factory: IDBFactory): Promise<void> =>
  dropSavedRows({ factory, database: INTERRUPTED_DB_NAME }, (key) => key.startsWith(`${account}:`));
