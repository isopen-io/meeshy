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
 * liste et ses contenus, le studio ses publications non envoyées : une seule base sur
 * l'appareil pour tout ce qui attend de partir, jamais un troisième magasin.
 * `save(key, undefined)` efface. IndexedDB garde les `File` tels quels.
 */
export type DeviceRecords = {
  readonly load: (key: string) => Promise<unknown>;
  readonly save: (key: string, value: unknown) => Promise<void>;
};

/** Où une liste range ses lignes, et ce qu'en savait une version antérieure. */
export type RowPlaces = {
  readonly prefix: string;
  /** La clé unique qui tenait toute la liste avant #8682. */
  readonly legacyKey: string;
  readonly idOf: (row: unknown) => string | null;
  /** Les lignes d'une ancienne liste ; un tableau par défaut. */
  readonly rowsIn?: (list: unknown) => readonly unknown[];
  readonly state?: RowState;
  /** Le rangement de #26826, déjà servi : la liste des états sous une clé, un contenu par ligne à côté. */
  readonly legacySplit?: { readonly listKey: string; readonly prefix: string };
};

/** Ce qui change souvent dans une ligne lourde se range à part (#26826) : `update` n'écrit que lui, jamais les fichiers. */
export type RowState = {
  readonly prefix: string;
  readonly split: (row: unknown) => { readonly content: unknown; readonly state: unknown };
  readonly join: (content: unknown, state: unknown) => unknown;
  /** L'état à garder quand un autre onglet en a écrit un entre-temps. */
  readonly merge: (held: unknown, next: unknown) => unknown;
};

/** La base entière : des valeurs sous une clé, des listes à une ligne par élément, et le verrou de repli entre onglets. */
export type DeviceBase = DeviceRecords & {
  readonly rows: (places: RowPlaces) => DeviceRows;
  readonly leases?: DeviceLeases;
};

export function memoryDeviceRecords(): DeviceBase {
  const rows = new Map<string, unknown>();
  return {
    rows: ({ prefix }) => ({
      list: async () => [...rows].filter(([key]) => key.startsWith(prefix)).map(([, value]) => value),
      get: async (id) => rows.get(`${prefix}${id}`),
      add: async (id, value) => void rows.set(`${prefix}${id}`, value),
      update: async (id, value) => {
        if (rows.has(`${prefix}${id}`)) rows.set(`${prefix}${id}`, value);
      },
      remove: async (ids) => ids.forEach((id) => rows.delete(`${prefix}${id}`)),
    }),
    load: async (key) => rows.get(key),
    save: async (key, value) => {
      if (value === undefined) rows.delete(key);
      else rows.set(key, value);
    },
  };
}

/** Indisponible (navigation privée, quota, aucun IndexedDB) ⇒ chaque accès REJETTE, et l'appelant le dit. */
export function idbDeviceRecords(factory: IDBFactory | undefined = typeof indexedDB === 'undefined' ? undefined : indexedDB): DeviceBase {
  if (factory === undefined) {
    const unavailable = () => Promise.reject(new Error('IndexedDB indisponible'));
    return { load: unavailable, save: unavailable, rows: () => ({ list: unavailable, get: unavailable, add: unavailable, update: unavailable, remove: unavailable }) };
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
    rows: (places) => idbDeviceRows(factory, places),
    leases: idbDeviceLeases(factory),
  };
}

/**
 * **UNE LISTE, UNE LIGNE PAR ÉLÉMENT** (#8682) — réécrite en entier depuis la
 * mémoire d'un onglet, une liste rangée sous une seule clé effaçait ce qu'un
 * autre onglet venait d'ajouter, et ressuscitait ce qu'il venait d'effacer.
 */
export type DeviceRows = {
  /** Reprend d'abord, d'un seul geste, la liste qu'une version antérieure tenait sous `legacyKey` ; sinon la lit telle quelle. */
  readonly list: () => Promise<readonly unknown[]>;
  readonly get: (id: string) => Promise<unknown>;
  readonly add: (id: string, value: unknown) => Promise<void>;
  /** N'écrit que si la ligne est ENCORE là : un autre onglet a pu l'effacer. */
  readonly update: (id: string, value: unknown) => Promise<void>;
  readonly remove: (ids: readonly string[]) => Promise<void>;
};

/** Les identifiants repris de l'ancienne liste, les plus récents seulement : aucun contenu, aucun compte. */
const TAKEN_KEY = 'taken';
const TAKEN_KEPT = 500;

const idsOf = (value: unknown): readonly string[] => (Array.isArray(value) ? value.filter((id): id is string => typeof id === 'string') : []);

export function idbDeviceRows(factory: IDBFactory, places: RowPlaces): DeviceRows {
  const { prefix, legacyKey, idOf, rowsIn = (list) => (Array.isArray(list) ? list : []), state, legacySplit } = places;
  const keyOf = (id: string): string => `${prefix}${id}`;
  const stateKeyOf = (id: string): string => `${state?.prefix ?? ''}${id}`;
  const write = (work: (store: IDBObjectStore) => IDBRequest | null): Promise<void> => withStore(factory, 'readwrite', work, () => undefined);

  const put = (store: IDBObjectStore, id: string, row: unknown): IDBRequest => {
    if (state === undefined) return store.put(row, keyOf(id));
    const { content, state: progress } = state.split(row);
    store.put(progress, stateKeyOf(id));
    return store.put(content, keyOf(id));
  };

  const whole = (content: unknown, progress: unknown): unknown => (state === undefined || content === undefined ? content : state.join(content, progress));

  const legacyKeysAmong = (present: readonly string[]): readonly string[] =>
    present.filter((key) => key === legacyKey || (legacySplit !== undefined && (key === legacySplit.listKey || key.startsWith(legacySplit.prefix))));

  const listedIn = (list: unknown): readonly { readonly id: string }[] =>
    Array.isArray(list) ? list.filter((entry): entry is { readonly id: string } => typeof (entry as { readonly id?: unknown } | null)?.id === 'string') : [];

  /** Ce que les versions antérieures tenaient, demandé dans la transaction en cours : `read` se lit une fois `last` servi. */
  const legacyIn = (store: IDBObjectStore, present: readonly string[]) => {
    const keys = legacyKeysAmong(present);
    if (keys.length === 0) return null;
    const requests = new Map(keys.map((key): readonly [string, IDBRequest<unknown>] => [key, store.get(key)]));
    const last: IDBRequest<unknown> = store.get(TAKEN_KEY);
    const read = () => {
      const taken = idsOf(last.result);
      const states = legacySplit === undefined ? [] : listedIn(requests.get(legacySplit.listKey)?.result);
      const split = states.map((progress) => whole(requests.get(`${legacySplit?.prefix ?? ''}${progress.id}`)?.result, progress));
      const known = new Set(split.map(idOf));
      const rows = [...split, ...rowsIn(requests.get(legacyKey)?.result).filter((row) => !known.has(idOf(row)))].flatMap((row) => {
        const id = idOf(row);
        return id === null || taken.includes(id) ? [] : [{ id, row }];
      });
      return { taken, rows };
    };
    return { keys, last, read };
  };

  /**
   * Un onglet resté ouvert sur la version antérieure réécrit la liste ENTIÈRE, envois déjà repris compris : ce qui a
   * été repris une fois ne l'est plus jamais. Sa ligne est là, avec ses progrès, ou elle a été retirée.
   */
  const splitLegacy = (): Promise<void> =>
    write((store) => {
      const present = store.getAllKeys();
      present.onsuccess = () => {
        const legacy = legacyIn(store, present.result.map(String));
        if (legacy === null) return;
        legacy.last.onsuccess = () => {
          const { taken, rows } = legacy.read();
          rows.forEach(({ id, row }) => put(store, id, row));
          if (rows.length > 0) store.put([...taken, ...rows.map(({ id }) => id)].slice(-TAKEN_KEPT), TAKEN_KEY);
          legacy.keys.forEach((key) => store.delete(key));
        };
      };
      return present;
    });

  /**
   * L'ancienne liste que la reprise n'a pas pu réécrire (stockage plein) perd aussi ce qui se retire, et rien d'autre.
   * Refusée même ainsi, elle part entière : rien d'un compte déconnecté ne reste sur l'appareil.
   */
  const removeFromLegacy = (ids: readonly string[]): Promise<void> => {
    const shrink = (store: IDBObjectStore, key: string, kept: (list: unknown) => { readonly before: number; readonly rows: readonly unknown[] }): void => {
      const legacy = store.get(key);
      legacy.onsuccess = () => {
        const { before, rows } = kept(legacy.result);
        if (rows.length === before) return;
        /* Effacée D'ABORD : sur un appareil plein, c'est la place rendue qui laisse réécrire les autres envois. */
        store.delete(key);
        if (rows.length > 0) store.put(rows, key);
      };
    };
    const without = (rows: readonly unknown[], id: (row: unknown) => string | null) => ({ before: rows.length, rows: rows.filter((row) => !ids.includes(id(row) ?? '')) });
    const keepOthers = write((store) => {
      if (legacySplit !== undefined) {
        ids.forEach((id) => store.delete(`${legacySplit.prefix}${id}`));
        shrink(store, legacySplit.listKey, (list) => without(listedIn(list), (entry) => (entry as { readonly id: string }).id));
      }
      shrink(store, legacyKey, (list) => without(rowsIn(list), idOf));
      return null;
    });
    return keepOthers.catch(() =>
      write((store) => {
        const present = store.getAllKeys();
        present.onsuccess = () => legacyKeysAmong(present.result.map(String)).forEach((key) => store.delete(key));
        return present;
      }),
    );
  };

  const rowsOf = (): Promise<readonly unknown[]> => {
    const requests: { readonly content: IDBRequest<unknown>; readonly progress: IDBRequest<unknown> | undefined }[] = [];
    const held = new Set<string>();
    const old: { legacy: ReturnType<typeof legacyIn> } = { legacy: null };
    return withStore(
      factory,
      'readonly',
      (store) => {
        const keys = store.getAllKeys();
        keys.onsuccess = () => {
          const present = keys.result.map(String);
          old.legacy = legacyIn(store, present);
          present
            .filter((key) => key.startsWith(prefix))
            .forEach((key) => {
              held.add(key);
              requests.push({ content: store.get(key), progress: state === undefined ? undefined : store.get(stateKeyOf(key.slice(prefix.length))) });
            });
        };
        return keys;
      },
      () => [
        ...requests.map(({ content, progress }) => whole(content.result, progress?.result)),
        ...(old.legacy?.read().rows ?? []).filter(({ id }) => !held.has(keyOf(id))).map(({ row }) => row),
      ],
    );
  };

  /** La clé seule dit si la ligne est encore là : relire ses fichiers à chaque progrès coûterait autant que les écrire. */
  const updateState = (id: string, value: unknown, { split, merge }: RowState): Promise<void> =>
    write((store) => {
      const present = store.getAllKeys();
      present.onsuccess = () => {
        if (!present.result.includes(keyOf(id))) return;
        const held = store.get(stateKeyOf(id));
        held.onsuccess = () => store.put(merge(held.result, split(value).state), stateKeyOf(id));
      };
      return present;
    });

  return {
    get: (id) => {
      const kept: { progress?: IDBRequest<unknown> } = {};
      return withStore(
        factory,
        'readonly',
        (store) => {
          if (state !== undefined) kept.progress = store.get(stateKeyOf(id));
          return store.get(keyOf(id));
        },
        (request): unknown => whole(request?.result, kept.progress?.result),
      );
    },
    list: () => splitLegacy().catch(() => undefined).then(rowsOf),
    add: (id, value) => write((store) => put(store, id, value)),
    update: (id, value) =>
      state !== undefined
        ? updateState(id, value, state)
        : write((store) => {
            const held = store.get(keyOf(id));
            held.onsuccess = () => {
              if (held.result !== undefined) store.put(value, keyOf(id));
            };
            return held;
          }),
    remove: (ids) =>
      ids.length === 0
        ? Promise.resolve()
        : write((store) => {
            if (state !== undefined) ids.forEach((id) => store.delete(stateKeyOf(id)));
            return ids.map((id) => store.delete(keyOf(id))).at(-1) ?? null;
          }).then(() => removeFromLegacy(ids)),
  };
}

/**
 * **UN BAIL SUR L'APPAREIL** (#8682) — le verrou des navigateurs sans Web
 * Locks : une ligne à échéance, prise et rendue dans une transaction que la
 * base sérialise entre les onglets. Un onglet mort la laisse expirer.
 */
export type DeviceLeases = {
  /**
   * `true` : le bail est à `holder` jusqu'à `until`. Un bail qui finit plus d'une durée entière après `until` date
   * d'avant un grand recul de l'horloge et ne retient plus personne ; un petit recul ne vole pas un bail vivant.
   */
  readonly claim: (name: string, holder: string, terms: { readonly now: number; readonly until: number }) => Promise<boolean>;
  /** `false` : le bail n'est plus à `holder` — repris par un autre, ou repris puis rendu. */
  readonly renew: (name: string, holder: string, until: number) => Promise<boolean>;
  readonly release: (name: string, holder: string) => Promise<void>;
};

export function idbDeviceLeases(factory: IDBFactory): DeviceLeases {
  const keyOf = (name: string): string => `lease:${name}`;
  const heldBy = (row: unknown): { readonly holder: string; readonly until: number } | null => {
    const { holder, until } = (typeof row === 'object' && row !== null ? row : {}) as { readonly holder?: unknown; readonly until?: unknown };
    return typeof holder === 'string' && typeof until === 'number' ? { holder, until } : null;
  };
  const take = (name: string, lease: { readonly holder: string; readonly until: number }, free: (current: ReturnType<typeof heldBy>) => boolean): Promise<boolean> => {
    const answer = { mine: false };
    return withStore(
      factory,
      'readwrite',
      (store) => {
        const row = store.get(keyOf(name));
        row.onsuccess = () => {
          if (!free(heldBy(row.result))) return;
          answer.mine = true;
          store.put(lease, keyOf(name));
        };
        return row;
      },
      () => answer.mine,
    );
  };
  return {
    claim: (name, holder, { now, until }) => take(name, { holder, until }, (current) => current === null || current.holder === holder || current.until <= now || current.until > until + (until - now)),
    renew: (name, holder, until) => take(name, { holder, until }, (current) => current?.holder === holder),
    release: (name, holder) =>
      withStore(
        factory,
        'readwrite',
        (store) => {
          const lease = store.get(keyOf(name));
          lease.onsuccess = () => {
            if (heldBy(lease.result)?.holder === holder) store.delete(keyOf(name));
          };
          return lease;
        },
        () => undefined,
      ),
  };
}
