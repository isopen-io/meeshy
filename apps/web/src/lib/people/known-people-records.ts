import type { ServedProfileDecorItem } from '@meeshy/shared/types/profile-decor';

import type { KnownPersonEntry } from './known-people-store';

/**
 * **LE CACHE DE PERSONNES SUR L'APPAREIL** (#23240) — une base IndexedDB,
 * une ligne par COMPTE (la table de ses personnes) : un compte ne relit jamais
 * ce qu'un autre a vu. Sa ligne part à sa
 * déconnexion (`account-caches.ts#forgetAccountCaches`), les autres restent.
 *
 * La lecture est TOLÉRANTE : une entrée illisible se saute, une base
 * indisponible (navigation privée, quota) rend une table vide — le cache n'est
 * alors que celui de l'onglet.
 *
 * Une ligne porte la LOI sous laquelle ses personnes ont été apprises. Sous la
 * première (une liste nue), un surnom de groupe entrait sous la version du
 * compte : il nommerait la personne dans tous ses autres fils depuis que leurs
 * auteurs se lisent ici (#26651). Sous la deuxième, un document libre (le canevas
 * d'une publication) enseignait aussi : un nom inventé y tient la place du vrai,
 * sous la vraie version, et rien ne le ferait redemander (`person-positions.ts`).
 * Une ligne d'une autre loi se relit vide, et les personnes se rapprennent.
 */
export const KNOWN_PEOPLE_DB_NAME = 'meeshy-people';
const DB_VERSION = 1;
const STORE = 'people';
const LEARNING_LAW = 3;

export type KnownPeopleRecords = {
  readonly load: (account: string) => Promise<readonly KnownPersonEntry[]>;
  readonly save: (account: string, entries: readonly KnownPersonEntry[]) => Promise<void>;
};

type Loose = Readonly<Record<string, unknown>>;

const nullableText = (value: unknown): value is string | null => value === null || typeof value === 'string';

const entryOf = (value: unknown): KnownPersonEntry | null => {
  if (typeof value !== 'object' || value === null) return null;
  const row = value as Loose;
  if (typeof row['id'] !== 'string' || row['id'] === '') return null;
  if (!nullableText(row['username']) || !nullableText(row['displayName']) || !nullableText(row['avatar']) || !nullableText(row['identityVersion'])) return null;
  const ring = typeof row['ring'] === 'object' ? (row['ring'] as ServedProfileDecorItem | null) : null;
  return { id: row['id'], username: row['username'], displayName: row['displayName'], avatar: row['avatar'], ring, identityVersion: row['identityVersion'] };
};

const entriesOf = (value: unknown): readonly KnownPersonEntry[] =>
  Array.isArray(value) ? value.flatMap((row) => {
    const entry = entryOf(row);
    return entry === null ? [] : [entry];
  }) : [];

type StoredPeople = { readonly law: number; readonly people: readonly KnownPersonEntry[] };

const storedPeople = (entries: readonly KnownPersonEntry[]): StoredPeople => ({ law: LEARNING_LAW, people: [...entries] });

const learnedPeople = (value: unknown): readonly KnownPersonEntry[] =>
  typeof value === 'object' && value !== null && (value as Loose)['law'] === LEARNING_LAW ? entriesOf((value as Loose)['people']) : [];

export function memoryKnownPeopleRecords(): KnownPeopleRecords {
  const rows = new Map<string, readonly KnownPersonEntry[]>();
  return {
    load: async (account) => entriesOf(rows.get(account)),
    save: async (account, entries) => {
      rows.set(account, [...entries]);
    },
  };
}

const withStore = <T,>(factory: IDBFactory, mode: IDBTransactionMode, work: (store: IDBObjectStore) => IDBRequest, read: (request: IDBRequest) => T): Promise<T> =>
  new Promise((resolve, reject) => {
    try {
      const open = factory.open(KNOWN_PEOPLE_DB_NAME, DB_VERSION);
      open.onupgradeneeded = () => {
        if (!open.result.objectStoreNames.contains(STORE)) open.result.createObjectStore(STORE);
      };
      open.onerror = () => reject(open.error);
      open.onsuccess = () => {
        const db = open.result;
        try {
          const transaction = db.transaction(STORE, mode);
          const request = work(transaction.objectStore(STORE));
          transaction.oncomplete = () => {
            db.close();
            resolve(read(request));
          };
          transaction.onerror = () => {
            db.close();
            reject(transaction.error);
          };
          transaction.onabort = () => {
            db.close();
            reject(transaction.error);
          };
        } catch (error) {
          db.close();
          reject(error);
        }
      };
    } catch (error) {
      reject(error);
    }
  });

export function idbKnownPeopleRecords(factory: IDBFactory | undefined = typeof indexedDB === 'undefined' ? undefined : indexedDB): KnownPeopleRecords {
  if (factory === undefined) return { load: async () => [], save: async () => undefined };
  return {
    load: (account) => withStore(factory, 'readonly', (store) => store.get(account), (request) => learnedPeople(request.result)).catch(() => []),
    save: (account, entries) =>
      withStore(factory, 'readwrite', (store) => store.put(storedPeople(entries), account), () => undefined).catch(() => undefined),
  };
}

/** Le compte finit sur l'appareil : sa ligne part, celles des autres restent ; rejette si la base refuse (#8682). */
export const forgetKnownPeopleOf = (account: string, factory: IDBFactory): Promise<void> =>
  withStore(factory, 'readwrite', (store) => store.delete(account), () => undefined);
