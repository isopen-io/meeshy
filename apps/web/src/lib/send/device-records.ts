export const SEND_QUEUE_DB_NAME = 'meeshy-send-queue';
const SEND_QUEUE_DB_VERSION = 1;
const SEND_QUEUE_STORE = 'jobs';

const withStore = <T,>(factory: IDBFactory, mode: IDBTransactionMode, work: (store: IDBObjectStore) => IDBRequest | null, read: (request: IDBRequest | null) => T): Promise<T> =>
  new Promise((resolve, reject) => {
    try {
      const open = factory.open(SEND_QUEUE_DB_NAME, SEND_QUEUE_DB_VERSION);
      open.onupgradeneeded = () => {
        if (!open.result.objectStoreNames.contains(SEND_QUEUE_STORE)) open.result.createObjectStore(SEND_QUEUE_STORE);
      };
      open.onerror = () => reject(open.error);
      open.onsuccess = () => {
        const db = open.result;
        try {
          const transaction = db.transaction(SEND_QUEUE_STORE, mode);
          const request = work(transaction.objectStore(SEND_QUEUE_STORE));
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

/**
 * **LES ENREGISTREMENTS DE LA BASE DES ENVOIS** (#13416) — la file y tient sa
 * liste (`all`), le studio ses publications non envoyées : une seule base sur
 * l'appareil pour tout ce qui attend de partir, jamais un troisième magasin.
 * `save(key, undefined)` efface. IndexedDB garde les `File` tels quels.
 */
export type DeviceRecords = {
  readonly load: (key: string) => Promise<unknown>;
  readonly save: (key: string, value: unknown) => Promise<void>;
};

export function memoryDeviceRecords(): DeviceRecords {
  const rows = new Map<string, unknown>();
  return {
    load: async (key) => rows.get(key),
    save: async (key, value) => {
      if (value === undefined) rows.delete(key);
      else rows.set(key, value);
    },
  };
}

/** Indisponible (navigation privée, quota, aucun IndexedDB) ⇒ chaque accès REJETTE, et l'appelant le dit. */
export function idbDeviceRecords(factory: IDBFactory | undefined = typeof indexedDB === 'undefined' ? undefined : indexedDB): DeviceRecords {
  if (factory === undefined) {
    const unavailable = () => Promise.reject(new Error('IndexedDB indisponible'));
    return { load: unavailable, save: unavailable };
  }
  return {
    load: (key) => withStore(factory, 'readonly', (store) => store.get(key), (request): unknown => request?.result),
    save: (key, value) =>
      withStore(
        factory,
        'readwrite',
        (store) => (value === undefined ? store.delete(key) : store.put(value, key)),
        () => undefined,
      ),
  };
}

/**
 * **UNE LISTE, UNE LIGNE PAR ÉLÉMENT** (#8682) — réécrite en entier depuis la
 * mémoire d'un onglet, une liste rangée sous une seule clé effaçait ce qu'un
 * autre onglet venait d'ajouter, et ressuscitait ce qu'il venait d'effacer.
 */
export type DeviceRows = {
  /** Reprend d'abord, d'un seul geste, la liste qu'une version antérieure tenait sous `legacyKey`. */
  readonly list: () => Promise<readonly unknown[]>;
  readonly add: (id: string, value: unknown) => Promise<void>;
  /** N'écrit que si la ligne est ENCORE là : un autre onglet a pu l'effacer. */
  readonly update: (id: string, value: unknown) => Promise<void>;
  readonly remove: (ids: readonly string[]) => Promise<void>;
};

export function idbDeviceRows(factory: IDBFactory, places: { readonly prefix: string; readonly legacyKey: string; readonly idOf: (row: unknown) => string | null }): DeviceRows {
  const { prefix, legacyKey, idOf } = places;
  const keyOf = (id: string): string => `${prefix}${id}`;
  const write = (work: (store: IDBObjectStore) => IDBRequest | null): Promise<void> => withStore(factory, 'readwrite', work, () => undefined);

  const splitLegacy = (): Promise<void> =>
    write((store) => {
      const legacy = store.get(legacyKey);
      legacy.onsuccess = () => {
        if (legacy.result === undefined) return;
        const rows: readonly unknown[] = Array.isArray(legacy.result) ? legacy.result : [];
        rows.forEach((row) => {
          const id = idOf(row);
          if (id !== null) store.put(row, keyOf(id));
        });
        store.delete(legacyKey);
      };
      return legacy;
    });

  const rowsOf = (): Promise<readonly unknown[]> => {
    const requests: IDBRequest<unknown>[] = [];
    return withStore(
      factory,
      'readonly',
      (store) => {
        const keys = store.getAllKeys();
        keys.onsuccess = () => keys.result.filter((key) => String(key).startsWith(prefix)).forEach((key) => requests.push(store.get(key)));
        return keys;
      },
      () => requests.map((request) => request.result),
    );
  };

  return {
    list: () => splitLegacy().then(rowsOf),
    add: (id, value) => write((store) => store.put(value, keyOf(id))),
    update: (id, value) =>
      write((store) => {
        const held = store.get(keyOf(id));
        held.onsuccess = () => {
          if (held.result !== undefined) store.put(value, keyOf(id));
        };
        return held;
      }),
    remove: (ids) => (ids.length === 0 ? Promise.resolve() : write((store) => ids.map((id) => store.delete(keyOf(id))).at(-1) ?? null)),
  };
}
