import type { IncomingShare } from './incoming-share';

/**
 * LA BOÎTE DE RÉCEPTION DU WEB (#8884) — ce que `public/sw-share-target.js`
 * range en recevant le `POST /share` du système. La page le lit UNE fois et le
 * purge dans la même transaction : un partage ne se rejoue pas, et les fichiers
 * d'un tiers ne restent pas sur l'appareil au-delà de leur usage.
 *
 * Un partage a SA ligne, et la page s'ouvre avant que ses fichiers n'y soient
 * (#26814) : elle attend le verrou que le worker tient tant qu'il range.
 *
 * **JUMEAU GATÉ** avec le worker (un script classique n'importe aucun module) :
 * les littéraux ci-dessous sont les siens, et `sw-share-target.test.ts` écrit
 * avec l'un et lit avec l'autre sur les mêmes doubles.
 */
export const SHARE_DB_NAME = 'meeshy-share';
export const SHARE_DB_VERSION = 1;
export const SHARE_STORE_NAME = 'incoming';
export const SHARE_LOCK_PREFIX = 'meeshy-share:';
/** La ligne unique d'un worker d'avant #26814, qu'une page neuve peut encore trouver. */
export const LEGACY_SHARE_KEY = 'current';

/** Un partage qui attend plus longtemps (connexion, onglet oublié) n'est plus celui que l'utilisateur pense envoyer. */
export const SHARE_MAX_AGE_MS = 60 * 60 * 1000;

/** `lost` : annoncé, jamais rangé. `null` : rien à lire (déjà lu, expiré, adresse rouverte). */
export type WebShareArrival = IncomingShare | 'lost' | null;

type StoredShare = { readonly receivedAt: number; readonly files: readonly File[]; readonly text: string; readonly title: string; readonly url: string; readonly lost?: readonly string[] };

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;

const isStoredShare = (value: unknown): value is StoredShare =>
  isRecord(value) &&
  typeof value['receivedAt'] === 'number' &&
  Array.isArray(value['files']) &&
  value['files'].every((file) => file instanceof File) &&
  typeof value['text'] === 'string' &&
  typeof value['title'] === 'string' &&
  typeof value['url'] === 'string' &&
  (value['lost'] === undefined || (Array.isArray(value['lost']) && value['lost'].every((name) => typeof name === 'string')));

const lastResort: IDBFactory | undefined = typeof indexedDB === 'undefined' ? undefined : indexedDB;

/** Rend la main quand le worker a fini de ranger ce partage — ou quand il est mort : le navigateur libère alors son verrou. */
export async function whenShareReceived(id: string, signal?: AbortSignal, locks: LockManager | undefined = navigator.locks): Promise<void> {
  await locks?.request(SHARE_LOCK_PREFIX + id, signal === undefined ? {} : { signal }, () => undefined);
}

const arrivalOf = (row: unknown, now: number): WebShareArrival => {
  if (!isRecord(row) || typeof row['receivedAt'] !== 'number' || now - row['receivedAt'] > SHARE_MAX_AGE_MS) return null;
  if (row['receiving'] === true) return 'lost';
  return isStoredShare(row) ? incomingOf(row) : null;
};

/**
 * Lit puis efface, dans UNE transaction, avec ce qui est oublié depuis plus
 * d'une heure. Un partage expiré ou malformé est purgé et rend `null` ; un
 * stockage indisponible aussi — jamais une erreur qui remonterait à l'écran. La
 * promesse n'est rejetée que si `signal` interrompt l'attente : rien n'est lu.
 */
export async function takeWebShare(params: {
  readonly id: string | null;
  readonly signal?: AbortSignal;
  readonly indexedDB?: IDBFactory | undefined;
  readonly now?: () => number;
  readonly whenReceived?: (id: string, signal?: AbortSignal) => Promise<void>;
}): Promise<WebShareArrival> {
  const { id, signal, now = Date.now, whenReceived = whenShareReceived } = params;
  const factory = 'indexedDB' in params ? params.indexedDB : lastResort;
  if (factory === undefined) return null;
  if (id !== null) await whenReceived(id, signal);
  return arrivalOf(await takeRow(factory, id ?? LEGACY_SHARE_KEY, now()), now());
}

function takeRow(factory: IDBFactory, id: string, now: number): Promise<unknown> {
  return new Promise((resolve) => {
    let taken: unknown;
    try {
      const open = factory.open(SHARE_DB_NAME, SHARE_DB_VERSION);
      open.onupgradeneeded = () => {
        if (!open.result.objectStoreNames.contains(SHARE_STORE_NAME)) open.result.createObjectStore(SHARE_STORE_NAME);
      };
      open.onerror = () => resolve(undefined);
      open.onsuccess = () => {
        const db = open.result;
        const settle = (row: unknown): void => {
          db.close();
          resolve(row);
        };
        try {
          const tx = db.transaction(SHARE_STORE_NAME, 'readwrite');
          const rows = tx.objectStore(SHARE_STORE_NAME);
          const read = rows.get(id);
          read.onsuccess = () => {
            taken = read.result;
            rows.delete(id);
          };
          const known = rows.getAllKeys();
          known.onsuccess = () => known.result.filter((key) => now - Number.parseInt(String(key), 10) > SHARE_MAX_AGE_MS).forEach((key) => rows.delete(key));
          tx.oncomplete = () => settle(taken);
          tx.onerror = () => settle(undefined);
          tx.onabort = tx.onerror;
        } catch {
          settle(undefined);
        }
      };
    } catch {
      resolve(undefined);
    }
  });
}

const incomingOf = ({ files, text, title, url, lost = [] }: StoredShare): IncomingShare => ({ files, text, title, url, ...(lost.length === 0 ? {} : { lost }) });
