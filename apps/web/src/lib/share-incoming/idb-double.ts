/**
 * **UN `IDBFactory` POUR LES DEUX CÔTÉS DE LA BOÎTE DE RÉCEPTION** (#8884).
 *
 * `bun test` (happy-dom) n'implémente pas IndexedDB. `public/sw-share-target.js`
 * (qui écrit) et `web-inbox.ts` (qui lit puis efface) sont des jumeaux : un seul
 * double servi aux deux est le témoin qui rougirait si leurs littéraux
 * (base, magasin, clé) divergeaient. Sous-ensemble strict : `open`,
 * `onupgradeneeded`, une transaction, `put` / `get` / `delete` / `getAll` / `getAllKeys`, `oncomplete`, `deleteDatabase`, la montée de version.
 * `put` du double pose une ligne telle qu'une version ANTÉRIEURE l'aurait écrite.
 */
type Handler = ((event: { readonly target: unknown }) => void) | null;

class Request {
  result: unknown;
  error: unknown = null;
  onsuccess: Handler = null;
  onerror: Handler = null;
}

/** Le navigateur rend ses lignes PAR CLÉ, jamais dans l'ordre où elles sont arrivées. */
const sortedKeys = (rows: ReadonlyMap<string, unknown>): readonly string[] => [...rows.keys()].sort();

const weightOf = (rows: ReadonlyMap<string, unknown>): number => JSON.stringify([...rows]).length;

class Transaction {
  oncomplete: Handler = null;
  onerror: Handler = null;
  onabort: Handler = null;
  private pending = 0;
  private aborted = false;
  private active = false;
  private readonly waiting: (() => void)[] = [];
  private before: ReadonlyMap<string, unknown> = new Map();

  constructor(
    private readonly rows: Map<string, unknown>,
    private readonly refusesWrites: () => boolean,
    private readonly over: () => void,
    private readonly wrote: (value: unknown) => void,
  ) {}

  /** Son tour vient : ce qu'elle a demandé en attendant s'exécute. */
  begin(): void {
    this.active = true;
    this.before = new Map(this.rows);
    this.waiting.splice(0).forEach((operation) => operation());
  }

  objectStore(): { put(value: unknown, key: string): Request; get(key: string): Request; delete(key: string): Request; getAll(): Request; getAllKeys(): Request } {
    return {
      put: (value, key) => this.run(() => (this.refusesWrites() && !this.fits(value, key) ? this.abort() : (this.rows.set(key, value), this.wrote(value), key))),
      get: (key) => this.run(() => this.rows.get(key)),
      delete: (key) => this.run(() => (this.rows.delete(key), undefined)),
      getAll: () => this.run(() => sortedKeys(this.rows).map((key) => this.rows.get(key))),
      getAllKeys: () => this.run(() => sortedKeys(this.rows)),
    };
  }

  /** Un appareil PLEIN ne grandit plus : il écrit AVANT de rendre l'ancienne valeur, donc seule la place déjà effacée sert. */
  private fits(value: unknown, key: string): boolean {
    return weightOf(this.rows) + weightOf(new Map([[key, value]])) <= weightOf(this.before);
  }

  /** Abandonnée, une transaction ne laisse RIEN de ce qu'elle avait écrit. */
  private abort(): undefined {
    this.aborted = true;
    this.rows.clear();
    this.before.forEach((value, key) => this.rows.set(key, value));
    queueMicrotask(() => {
      this.over();
      this.onabort?.({ target: this });
    });
    return undefined;
  }

  private run(operation: () => unknown): Request {
    const request = new Request();
    this.pending += 1;
    const execute = (): void =>
      queueMicrotask(() => {
        if (this.aborted) return;
        request.result = operation();
        if (this.aborted) return;
        request.onsuccess?.({ target: request });
        this.pending -= 1;
        if (this.pending > 0) return;
        queueMicrotask(() => {
          if (this.aborted || this.pending > 0) return;
          this.over();
          this.oncomplete?.({ target: this });
        });
      });
    if (this.active) execute();
    else this.waiting.push(execute);
    return request;
  }
}

class Database {
  readonly stores = new Map<string, Map<string, unknown>>();
  readonly written: unknown[] = [];
  readonly objectStoreNames = { contains: (name: string): boolean => this.stores.has(name) };

  /** Une base posée par `put` est à la version 1 : une version supérieure la migre, comme le navigateur. */
  version = 1;

  constructor(private readonly refusesWrites: () => boolean) {}

  deleteObjectStore(name: string): void {
    this.stores.delete(name);
  }

  createObjectStore(name: string): void {
    this.stores.set(name, new Map());
  }

  /** Les écritures attendent leur tour, comme dans le navigateur : c'est ce qui fait tenir un bail entre deux onglets. */
  private readonly writers: Transaction[] = [];

  transaction(name: string, mode?: string): Transaction {
    const rows = this.stores.get(name);
    if (rows === undefined) throw new Error(`magasin absent : ${name}`);
    if (mode !== 'readwrite') {
      const reader = new Transaction(rows, this.refusesWrites, () => undefined, () => undefined);
      reader.begin();
      return reader;
    }
    const over = (): void => {
      this.writers.shift();
      this.writers[0]?.begin();
    };
    const writer = new Transaction(rows, this.refusesWrites, over, (value) => void this.written.push(value));
    this.writers.push(writer);
    if (this.writers.length === 1) writer.begin();
    return writer;
  }

  close(): void {}
}

class OpenRequest extends Request {
  onupgradeneeded: Handler = null;
}

export type FakeIndexedDb = {
  readonly factory: IDBFactory;
  readonly rowsOf: (database: string, store: string) => ReadonlyMap<string, unknown>;
  /** Chaque valeur écrite, dans l'ordre : ce que l'appareil a dû recopier. */
  readonly writtenTo: (database: string) => readonly unknown[];
  readonly failOpen: () => void;
  /** Chaque écriture abandonne sa transaction, comme un quota épuisé. */
  readonly failWrites: () => void;
  readonly put: (database: string, store: string, key: string, value: unknown) => void;
};

export function fakeIndexedDb(): FakeIndexedDb {
  const databases = new Map<string, Database>();
  let failing = false;
  let refusing = false;
  const refusesWrites = (): boolean => refusing;
  const factory = {
    open(name: string, version = 1) {
      const request = new OpenRequest();
      queueMicrotask(() => {
        if (failing) {
          request.error = new Error('stockage refusé');
          request.onerror?.({ target: request });
          return;
        }
        const known = databases.get(name);
        const database = known ?? new Database(refusesWrites);
        databases.set(name, database);
        request.result = database;
        const upgrades = known === undefined || version > known.version;
        database.version = Math.max(version, known?.version ?? 0);
        if (upgrades) request.onupgradeneeded?.({ target: request });
        request.onsuccess?.({ target: request });
      });
      return request;
    },
    deleteDatabase(name: string) {
      const request = new OpenRequest();
      queueMicrotask(() => {
        databases.delete(name);
        request.onsuccess?.({ target: request });
      });
      return request;
    },
  } as unknown as IDBFactory;
  return {
    factory,
    rowsOf: (database, store) => databases.get(database)?.stores.get(store) ?? new Map(),
    writtenTo: (database) => databases.get(database)?.written ?? [],
    failOpen: () => {
      failing = true;
    },
    failWrites: () => {
      refusing = true;
    },
    put: (database, store, key, value) => {
      const known = databases.get(database) ?? new Database(refusesWrites);
      databases.set(database, known);
      if (!known.objectStoreNames.contains(store)) known.createObjectStore(store);
      known.stores.get(store)?.set(key, value);
    },
  };
}
