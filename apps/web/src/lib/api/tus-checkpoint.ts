import { sha256Hex } from '@/lib/clear-print';

/**
 * **LE CHECKPOINT D'UN ENVOI TUS** (#11311, W5) — ce qui permet à un envoi
 * coupé de reprendre là où la passerelle l'a laissé, après un rechargement de
 * la page ou une mise en arrière-plan qui l'a tuée.
 *
 * Miroir de `TusUploadCheckpointStore` côté iOS (`TusUploadManager.swift:449-520`) :
 * une ligne par envoi, écrite après la création de la session puis après chaque
 * tranche acceptée, effacée à la fin. Le web ne hache pas les octets (un
 * fichier de plusieurs centaines de mégaoctets ne se relit pas pour une clé) :
 * l'EMPREINTE est celle que `tus-js-client` retient — nom, taille, date de
 * modification, type — plus ce qui change l'objet créé côté serveur (base de
 * l'API, contexte, aperçu flou). Un `File` relu depuis IndexedDB (la file
 * d'envoi) ou re-choisi dans le sélecteur garde ces quatre valeurs.
 *
 * **Meilleur effort, jamais un échec.** IndexedDB absente, refusée ou pleine :
 * `find` rend `null`, `save` et `remove` ne font rien, et l'envoi se déroule
 * comme avant ce lot. Une ligne illisible est ignorée, jamais rendue.
 */
export const TUS_CHECKPOINT_DB_NAME = 'meeshy-tus';
/** 2 (#8682) : les lignes de la version 1 portaient l'identité brute (le jeton d'un invité) ; elles partent à l'ouverture. */
export const TUS_CHECKPOINT_DB_VERSION = 2;
export const TUS_CHECKPOINT_STORE_NAME = 'checkpoints';

/** Les sessions de la passerelle sont ramassées après 24 h : un checkpoint plus vieux que 22 h (2 h de marge,
 * comme iOS) pointe vers une adresse qui répondra 404 — on le lâche avant de le payer. */
export const TUS_CHECKPOINT_MAX_AGE_MS = 22 * 60 * 60 * 1000;

export type TusCheckpoint = {
  /** L'adresse de la session, telle que `Location` l'a donnée (résolue contre la base). */
  readonly location: string;
  /** Le dernier offset ACCEPTÉ par la passerelle — un repère : `HEAD` fait foi à la reprise. */
  readonly offset: number;
  readonly fileSize: number;
  readonly fingerprint: string;
  readonly savedAt: number;
};

export type TusCheckpointStore = {
  readonly find: (fingerprint: string) => Promise<TusCheckpoint | null>;
  readonly save: (checkpoint: TusCheckpoint) => Promise<void>;
  readonly remove: (fingerprint: string) => Promise<void>;
};

/** Le condensé d'une identité — jamais elle : celle d'un invité est son jeton de session. */
const ownerPrint = (identity: string | null): string => sha256Hex(identity ?? '');

export function tusFingerprint(params: {
  readonly file: File;
  readonly base: string;
  readonly uploadContext: string;
  readonly thumbHash?: string;
  /** Le compte qui envoie : le même fichier envoyé par deux comptes fait deux sessions (#8682). */
  readonly identity?: string | null;
}): string {
  const { file, base, uploadContext, thumbHash, identity } = params;
  const sent = JSON.stringify([base, uploadContext, thumbHash ?? '', file.name, file.size, file.lastModified, file.type]);
  return `${ownerPrint(identity ?? null)}.${sha256Hex(sent)}`;
}

const isCheckpoint = (value: unknown): value is TusCheckpoint => {
  if (typeof value !== 'object' || value === null) return false;
  const row = value as Record<string, unknown>;
  return (
    typeof row['location'] === 'string' &&
    row['location'] !== '' &&
    typeof row['fingerprint'] === 'string' &&
    typeof row['offset'] === 'number' &&
    Number.isFinite(row['offset']) &&
    typeof row['fileSize'] === 'number' &&
    Number.isFinite(row['fileSize']) &&
    typeof row['savedAt'] === 'number'
  );
};

function strictTransact<T>(factory: IDBFactory, mode: IDBTransactionMode, work: (store: IDBObjectStore) => IDBRequest, read: (request: IDBRequest) => T): Promise<T> {
  return new Promise((resolve, reject) => {
    try {
      const open = factory.open(TUS_CHECKPOINT_DB_NAME, TUS_CHECKPOINT_DB_VERSION);
      open.onupgradeneeded = () => {
        if (open.result.objectStoreNames.contains(TUS_CHECKPOINT_STORE_NAME)) open.result.deleteObjectStore(TUS_CHECKPOINT_STORE_NAME);
        open.result.createObjectStore(TUS_CHECKPOINT_STORE_NAME);
      };
      open.onerror = () => reject(open.error);
      open.onsuccess = () => {
        const db = open.result;
        try {
          const transaction = db.transaction(TUS_CHECKPOINT_STORE_NAME, mode);
          const request = work(transaction.objectStore(TUS_CHECKPOINT_STORE_NAME));
          const settle = () => {
            db.close();
            reject(transaction.error);
          };
          transaction.oncomplete = () => {
            db.close();
            resolve(read(request));
          };
          transaction.onerror = settle;
          transaction.onabort = settle;
        } catch (error) {
          db.close();
          reject(error);
        }
      };
    } catch (error) {
      reject(error);
    }
  });
}

const transact = <T,>(
  factory: IDBFactory,
  mode: IDBTransactionMode,
  work: (store: IDBObjectStore) => IDBRequest,
  read: (request: IDBRequest) => T,
  fallback: T,
): Promise<T> => strictTransact(factory, mode, work, read).catch(() => fallback);

export function idbTusCheckpointStore(factory: IDBFactory | undefined = typeof indexedDB === 'undefined' ? undefined : indexedDB): TusCheckpointStore {
  if (factory === undefined) return noTusCheckpoints;
  return {
    find: (fingerprint) =>
      transact(
        factory,
        'readonly',
        (store) => store.get(fingerprint),
        (request): TusCheckpoint | null => (isCheckpoint(request.result) && request.result.fingerprint === fingerprint ? request.result : null),
        null,
      ),
    save: (checkpoint) =>
      transact(factory, 'readwrite', (store) => store.put({ ...checkpoint }, checkpoint.fingerprint), () => undefined, undefined),
    remove: (fingerprint) => transact(factory, 'readwrite', (store) => store.delete(fingerprint), () => undefined, undefined),
  };
}

const noTusCheckpoints: TusCheckpointStore = {
  find: async () => null,
  save: async () => undefined,
  remove: async () => undefined,
};

const deviceDatabases = (): IDBFactory | undefined => (typeof indexedDB === 'undefined' ? undefined : indexedDB);

/** Retire les lignes que `gone` désigne, dans UNE transaction ; rejette si la base refuse. */
function dropRows(factory: IDBFactory | undefined, gone: (key: string, row: unknown) => boolean): Promise<void> {
  if (factory === undefined) return Promise.resolve();
  return strictTransact(
    factory,
    'readwrite',
    (store) => {
      const keys = store.getAllKeys();
      const rows = store.getAll();
      rows.onsuccess = () =>
        keys.result.forEach((key, index) => {
          if (gone(String(key), rows.result[index])) store.delete(key);
        });
      return rows;
    },
    () => undefined,
  );
}

/** Une session finie emporte ses reprises ; rejette si la base refuse (#8682). */
export const forgetTusCheckpointsOf = (identity: string, factory: IDBFactory | undefined = deviceDatabases()): Promise<void> =>
  dropRows(factory, (key) => key.startsWith(`${ownerPrint(identity)}.`));

/** Les lignes que la passerelle ne reprendrait plus, et les illisibles. */
export const sweepTusCheckpoints = (now: number, factory: IDBFactory | undefined = deviceDatabases()): Promise<void> =>
  dropRows(factory, (_key, row) => !isCheckpoint(row) || now - row.savedAt > TUS_CHECKPOINT_MAX_AGE_MS).catch(() => undefined);

const leased = new Set<string>();

/**
 * **UNE SESSION TUS N'A QU'UN ENVOI À LA FOIS** — miroir de `TusUploadLeases`
 * (iOS). Le studio pré-monte un fond que la publication remonte ensuite : deux
 * envois des mêmes octets qui se partageraient une session écriraient chacun
 * leur offset sur la même ligne. Rend la libération, ou `null` quand un autre
 * envoi tient déjà l'empreinte — l'appelant envoie alors SANS checkpoint.
 */
export function claimTusLease(fingerprint: string): (() => void) | null {
  if (leased.has(fingerprint)) return null;
  leased.add(fingerprint);
  return () => void leased.delete(fingerprint);
}
