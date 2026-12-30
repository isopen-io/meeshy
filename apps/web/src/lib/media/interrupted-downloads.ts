import { sessionStore, type SessionStoreApi } from '@/lib/api/session';
import { dropSavedRows, savedRowsTransaction } from '@/lib/gallery/saved-registry';

/**
 * LES TÉLÉCHARGEMENTS INTERROMPUS (#26838) — jumeau de `PartialDownloadShelf`
 * (iOS) et de `PartialDownloads` (Android). Les octets reçus avant une coupure,
 * une annulation ou la fermeture de l'onglet restent sur l'appareil ; le
 * téléchargement suivant, un jour ou un mois plus tard, ne demande que la suite.
 *
 * Rangés par COMPTE et par fichier : l'adresse signée change, pas le fichier.
 * Une déconnexion efface ceux du compte (`account-databases.ts`), une
 * suppression celui de la pièce (`forget-interrupted.ts`). Un début que personne
 * ne reprend part au bout de `INTERRUPTED_MAX_AGE_MS`. Sans compte (invité,
 * visiteur), rien n'est lu ni écrit.
 *
 * Meilleur effort : une base refusée ou pleine rend la reprise impossible,
 * jamais le téléchargement.
 */
export const INTERRUPTED_DB_NAME = 'meeshy-interrupted';
export const INTERRUPTED_BUDGET_BYTES = 500 * 1024 * 1024;
export const INTERRUPTED_MAX_AGE_MS = 90 * 24 * 60 * 60 * 1000;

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
  /** L'identifiant de la pièce : une suppression ne nomme que lui. */
  readonly mediaId: string;
};

export type InterruptedDownloads = {
  readonly read: (url: string) => Promise<InterruptedDownload | null>;
  readonly append: (url: string, part: InterruptedPart) => Promise<void>;
  readonly forget: (url: string) => Promise<void>;
  readonly forgetPieces: (mediaIds: readonly string[]) => Promise<void>;
  /** Les abandonnés partent, puis les plus anciens jusqu'à tenir dans le budget ; celui de `url`, qu'on télécharge, ne cède pas sa place. */
  readonly trim: (url: string) => Promise<void>;
};

type Head = { readonly validator: string; readonly total: number; readonly bytes: number; readonly count: number; readonly at: number; readonly mediaId: string };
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
  forgetPieces: async () => undefined,
  trim: async () => undefined,
};

const HEAD = '|head';
const PART = '|part|';

/** `…/attachments/signed/<jeton>/<clé>` : le jeton change chaque heure, la clé dit le fichier (jumeau de `MediaCacheIdentity`, iOS). */
const SIGNED_FOR_READER = /\/attachments\/signed\/[^/]+\//;

/** L'identité du fichier qu'une adresse désigne, quelle que soit l'heure où elle a été signée. */
export const fileOf = (url: string): string => (url.split(/[?#]/, 1)[0] ?? url).replace(SIGNED_FOR_READER, '/attachments/file/');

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
  const keyOf = (url: string): string => `${owner}:${fileOf(url)}`;
  const drop = (key: string): Promise<void> => dropSavedRows(place, (row) => row === `${key}${HEAD}` || row.startsWith(`${key}${PART}`));
  const headsOf = async (): Promise<readonly { readonly key: string; readonly head: Head }[]> => {
    const requests: { readonly key: string; readonly request: IDBRequest<Head | undefined> }[] = [];
    return savedRowsTransaction<readonly { readonly key: string; readonly head: Head }[]>(
      place,
      'readonly',
      (store) => {
        const keys = store.getAllKeys();
        keys.onsuccess = () =>
          keys.result
            .map(String)
            .filter((key) => key.endsWith(HEAD))
            .forEach((key) => requests.push({ key: key.slice(0, -HEAD.length), request: store.get(key) }));
        return keys;
      },
      () => requests.flatMap(({ key, request }) => (request.result === undefined ? [] : [{ key, head: request.result }])),
      [],
    );
  };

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
    append: async (url, { validator, total, index, start, blob, mediaId }) => {
      if (accountOf() !== owner) return;
      const part: StoredPart = { validator, start, blob };
      const head: Head = { validator, total, bytes: start + blob.size, count: index + 1, at: now(), mediaId };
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
    forgetPieces: async (mediaIds) => {
      const gone = (await headsOf()).filter(({ head }) => mediaIds.includes(head.mediaId));
      await Promise.all(gone.map(({ key }) => drop(key)));
    },
    trim: async (url) => {
      const heads = await headsOf();
      const isAbandoned = ({ head }: { readonly head: Head }): boolean => now() - head.at > INTERRUPTED_MAX_AGE_MS;
      const alive = heads.filter((entry) => !isAbandoned(entry));
      const oldestFirst = alive.filter(({ key }) => key !== keyOf(url)).toSorted((a, b) => a.head.at - b.head.at);
      const { over } = oldestFirst.reduce<{ readonly over: readonly string[]; readonly total: number }>(
        (acc, { key, head }) => (acc.total <= budgetBytes ? acc : { over: [...acc.over, key], total: acc.total - head.bytes }),
        { over: [], total: alive.reduce((sum, { head }) => sum + head.bytes, 0) },
      );
      await Promise.all([...heads.filter(isAbandoned).map(({ key }) => key), ...over].map(drop));
    },
  };
}

/** Le compte finit sur l'appareil : ses débuts partent, ceux des autres restent (#8682). */
export const forgetInterruptedOf = (account: string, factory: IDBFactory): Promise<void> =>
  dropSavedRows({ factory, database: INTERRUPTED_DB_NAME }, (key) => key.startsWith(`${account}:`));
