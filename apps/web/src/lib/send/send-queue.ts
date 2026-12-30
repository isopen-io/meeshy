import { whileHeld } from '@/lib/api/identity-bound';

import { idbDeviceRows } from './device-records';
import type { SendPayload, SendPlanEntry } from './send-sheet-plan';
import { createSendRun, pendingKeysOf, type SendRun, type SendRunSnapshot, type SendSheetPorts } from './send-sheet-run';

/**
 * LA FILE D'ENVOI DURABLE (#10948, planche « partage unique », V6) — un envoi
 * lancé depuis l'écran de partage ne vit PAS dans la feuille : il vit ici.
 *
 * - **La feuille peut se fermer pendant l'envoi** : la file continue.
 * - **Hors ligne, rien n'est refusé** : la cible passe « En file » et part au
 *   retour du réseau, dans l'ordre d'arrivée des envois (FIFO).
 * - **Fermer l'application ne perd rien** : chaque progrès écrit l'envoi —
 *   son plan, son contenu (les fichiers compris, qu'IndexedDB sait garder) et
 *   l'instantané du moteur — et le lancement suivant le reprend où il
 *   s'était arrêté, sous les MÊMES identifiants de message (la passerelle
 *   dédoublonne ce dont l'accusé s'était perdu).
 *
 * Un envoi dont chaque cible est partie ou a été refusée pour de bon quitte le
 * stockage ; il reste en mémoire le temps que la feuille et le toast le lisent.
 * **Une ligne par envoi** (#8682) : deux onglets partagent la file de
 * l'appareil, et chacun n'écrit que les siens. Avant de jouer, l'appareil est
 * relu : un envoi qu'un autre onglet a mené à bout, ou effacé avec son compte,
 * quitte aussi cette mémoire.
 *
 * Le stockage est un PORT : IndexedDB en vrai (`idbSendQueueStorage`), la
 * mémoire si l'appareil le refuse (fenêtre privée) — jamais une erreur.
 */

export type StoredSendJob = {
  readonly id: string;
  readonly createdAt: number;
  /** Le compte qui a fait l'envoi : seul lui le joue, et l'oublier l'efface. */
  readonly viewerId: string;
  readonly entries: readonly SendPlanEntry[];
  readonly payload: SendPayload;
  readonly language: string;
  /** Le nom de chaque cible, pour dire « Envoyé à Ana » sans relire un cache. */
  readonly labels: Readonly<Record<string, string>>;
  readonly snapshot?: SendRunSnapshot;
};

export type SendQueueStorage = {
  readonly load: () => Promise<readonly StoredSendJob[]>;
  readonly add: (job: StoredSendJob) => Promise<void>;
  /** N'écrit que si l'envoi est ENCORE rangé : un autre onglet a pu l'effacer. */
  readonly update: (job: StoredSendJob) => Promise<void>;
  readonly remove: (ids: readonly string[]) => Promise<void>;
};

export type QueuedSend = {
  readonly id: string;
  readonly viewerId: string;
  readonly run: SendRun;
  readonly labels: Readonly<Record<string, string>>;
};

/** Un envoi adopté, et le compte pour qui ses ports parlent. */
type LiveSend = QueuedSend & { readonly owner: SendSheetPorts['owner'] };

export type SendQueue = {
  /** Écrit l'envoi, puis le joue à son tour. */
  readonly submit: (job: Omit<StoredSendJob, 'id' | 'createdAt' | 'snapshot'>, ports: SendSheetPorts) => QueuedSend;
  /** Relit le stockage (lancement) et rejoue ce qui n'était pas parti, échecs rejouables compris. */
  readonly resume: () => Promise<void>;
  /** Le réseau ou le compte est revenu : rejoue, dans l'ordre, ce qui attendait. */
  readonly flush: () => Promise<void>;
  /** Le compte quitte l'appareil : ses envois aussi. */
  readonly forget: (viewerId: string) => Promise<void>;
  /** Les envois du compte ACTIF — jamais ceux d'un autre. */
  readonly jobs: () => readonly QueuedSend[];
  readonly subscribe: (listener: () => void) => () => void;
};

export function memorySendQueueStorage(initial: readonly StoredSendJob[] = []): SendQueueStorage & { readonly current: () => readonly StoredSendJob[] } {
  let rows = initial;
  return {
    load: async () => rows,
    add: async (job) => {
      rows = [...rows.filter((row) => row.id !== job.id), job];
    },
    update: async (job) => {
      rows = rows.map((row) => (row.id === job.id ? job : row));
    },
    remove: async (ids) => {
      rows = rows.filter((row) => !ids.includes(row.id));
    },
    current: () => rows,
  };
}

const KEPT_FINISHED = 5;

/** Réessayer seul un envoi en échec rejouable alors que l'appareil se croit en ligne : à délai croissant, plafonné. */
export const SEND_RETRY_DELAYS_MS: readonly number[] = [5_000, 15_000, 60_000, 300_000];

const randomId = (): string =>
  typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function' ? crypto.randomUUID() : `job-${Date.now()}-${Math.random().toString(36).slice(2)}`;

const defaultSchedule = (work: () => void, ms: number): void => {
  const handle: unknown = setTimeout(work, ms);
  if (typeof handle === 'object' && handle !== null && 'unref' in handle && typeof handle.unref === 'function') handle.unref();
};

const hasOwner = (row: StoredSendJob): boolean => typeof (row as { readonly viewerId?: unknown }).viewerId === 'string' && row.viewerId !== '';

const replayableFailure = (run: SendRun): boolean => {
  const state = run.getState();
  return state.order.some((key) => {
    const status = state.statuses[key];
    return status?.state === 'failed' && status.failure.kind !== 'refused';
  });
};

export function createSendQueue(params: {
  readonly storage: SendQueueStorage;
  /** Les ports d'un envoi relu au lancement — chargés seulement s'il y en a un. */
  readonly portsFor: (language: string) => Promise<SendSheetPorts>;
  /** Le compte actif : la file ne joue que ses envois. */
  readonly activeViewer: () => string | null;
  readonly now?: () => number;
  readonly newId?: () => string;
  readonly schedule?: (work: () => void, ms: number) => void;
}): SendQueue {
  const now = params.now ?? Date.now;
  const newId = params.newId ?? randomId;
  const schedule = params.schedule ?? defaultSchedule;
  const stored = new Map<string, StoredSendJob>();
  const live = new Map<string, LiveSend>();
  /** Les envois vus sur l'appareil, et ceux que cet onglet en a retirés. */
  const onDevice = new Set<string>();
  const removed = new Set<string>();
  const listeners = new Set<() => void>();
  let chain: Promise<void> = Promise.resolve();
  let writing: Promise<void> = Promise.resolve();
  let attempt = 0;
  let retryArmed = false;

  const notify = (): void => listeners.forEach((listener) => listener());

  /* Les écritures s'enchaînent ; un stockage qui refuse n'arrête jamais l'envoi. */
  const write = (work: () => Promise<void>): Promise<void> => (writing = writing.then(work).catch(() => undefined));

  const add = (job: StoredSendJob): void => {
    stored.set(job.id, job);
    void write(() => params.storage.add(job).then(() => void onDevice.add(job.id)));
  };

  const remove = (ids: readonly string[]): Promise<void> => {
    ids.forEach((id) => {
      stored.delete(id);
      removed.add(id);
    });
    return ids.length === 0 ? writing : write(() => params.storage.remove(ids));
  };

  /* L'appareil fait foi. Un envoi écrit sans compte (avant #10948 bis) ne se joue sous aucun : il le quitte. */
  const reconcile = async (): Promise<void> => {
    const rows = await params.storage.load().catch(() => null);
    if (rows === null) return;
    void remove(rows.filter((row) => !hasOwner(row)).map((row) => row.id));
    const present = new Set(rows.map((row) => row.id));
    [...stored.keys()]
      .filter((id) => onDevice.has(id) && !present.has(id))
      .forEach((id) => {
        stored.delete(id);
        live.delete(id);
        removed.add(id);
      });
    rows
      .filter((row) => hasOwner(row) && !removed.has(row.id))
      .forEach((row) => {
        onDevice.add(row.id);
        if (!stored.has(row.id)) stored.set(row.id, row);
      });
  };

  /* À son tour parmi les écritures : lue pendant un ajout, la liste ferait croire cet envoi effacé ailleurs. */
  const readDevice = (): Promise<void> => write(reconcile);

  const mine = (queued: QueuedSend): boolean => queued.viewerId === params.activeViewer();
  const activeJobs = (): readonly LiveSend[] => [...live.values()].filter(mine);

  const settle = (id: string, run: SendRun, snapshot: SendRunSnapshot): void => {
    const job = stored.get(id);
    if (job === undefined || live.get(id)?.run !== run) return;
    if (pendingKeysOf(run.getState()).length === 0) void remove([id]);
    else {
      const progressed = { ...job, snapshot };
      stored.set(id, progressed);
      void write(() => params.storage.update(progressed));
    }
    notify();
  };

  /* Les envois FINIS ne restent en mémoire que le temps d'être lus : les plus récents, pas toute la session. */
  const prune = (): void => {
    const finished = [...live.values()].filter((queued) => !stored.has(queued.id) && pendingKeysOf(queued.run.getState()).length === 0);
    finished.slice(0, Math.max(0, finished.length - KEPT_FINISHED)).forEach((queued) => live.delete(queued.id));
  };

  /* Le compte parti, son tour finit : la réponse qu'il attendait ne se règle jamais, et la file est à tous (#8682). */
  const enqueue = (queued: LiveSend, work: () => Promise<void>): Promise<void> => {
    const turn = async (): Promise<void> => {
      if (queued.owner?.held() === false || live.get(queued.id) !== queued) return;
      await whileHeld(work(), queued.owner);
    };
    const next = chain.then(turn, turn);
    chain = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  };

  const adopt = (job: StoredSendJob, ports: SendSheetPorts): LiveSend => {
    const run = createSendRun({
      entries: job.entries,
      payload: job.payload,
      language: job.language,
      ports,
      ...(job.snapshot === undefined ? {} : { resume: job.snapshot }),
      onProgress: (snapshot) => settle(job.id, run, snapshot),
    });
    const queued: LiveSend = { id: job.id, viewerId: job.viewerId, run, labels: job.labels, owner: ports.owner };
    live.set(job.id, queued);
    return queued;
  };

  const armRetry = (): void => {
    if (retryArmed) return;
    if (!activeJobs().some((queued) => replayableFailure(queued.run))) {
      attempt = 0;
      return;
    }
    const delay = SEND_RETRY_DELAYS_MS[Math.min(attempt, SEND_RETRY_DELAYS_MS.length - 1)] ?? 300_000;
    attempt += 1;
    retryArmed = true;
    schedule(() => {
      retryArmed = false;
      void flush();
    }, delay);
  };

  /** Rejoue un envoi du compte actif : les échecs rejouables et la file d'abord, puis ce qui n'a jamais été joué. */
  const replay = (queued: LiveSend): Promise<void> =>
    enqueue(queued, async () => {
      if (!mine(queued)) return;
      await queued.run.retryFailed();
      await queued.run.start();
    });

  /** Les ports d'un compte parti ne servent plus, même s'il revient : ses envois quittent la mémoire, et se reprennent sur l'appareil. */
  const retireDeparted = (): void =>
    [...live.values()]
      .filter((queued) => stored.has(queued.id) && queued.owner?.held() === false)
      .forEach((queued) => live.delete(queued.id));

  /** Adopte les envois du compte actif que le stockage tient encore. */
  const wake = async (): Promise<void> => {
    await readDevice();
    retireDeparted();
    const viewer = params.activeViewer();
    if (viewer === null) return;
    const rows = [...stored.values()].filter((row) => row.viewerId === viewer && !live.has(row.id)).sort((a, b) => a.createdAt - b.createdAt);
    const ready = await Promise.all(rows.map(async (row) => ({ row, ports: await params.portsFor(row.language) })));
    /* Un autre réveil a pu adopter l'envoi, ou le compte partir, pendant que les ports se chargeaient. */
    const adoptable = ready.filter(({ row, ports }) => stored.has(row.id) && !live.has(row.id) && ports.owner?.held() !== false);
    adoptable.forEach(({ row, ports }) => adopt(row, ports));
    if (adoptable.length > 0) notify();
  };

  async function flush(): Promise<void> {
    await wake();
    await Promise.all(activeJobs().map(replay));
    armRetry();
  }

  return {
    submit: (job, ports) => {
      prune();
      const full: StoredSendJob = { ...job, id: newId(), createdAt: now() };
      add(full);
      const queued = adopt(full, ports);
      notify();
      void enqueue(queued, () => queued.run.start()).then(armRetry);
      return queued;
    },
    resume: flush,
    flush,
    forget: async (viewerId) => {
      await readDevice();
      [...live.values()].filter((queued) => queued.viewerId === viewerId).forEach((queued) => live.delete(queued.id));
      const erased = remove([...stored.values()].filter((row) => row.viewerId === viewerId).map((row) => row.id));
      notify();
      await erased;
    },
    jobs: activeJobs,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
}

const SEND_ROWS_PREFIX = 'send:';
/** La liste entière sous une seule clé, telle qu'on l'écrivait avant #8682. */
const LEGACY_LIST_KEY = 'all';

export { SEND_QUEUE_DB_NAME, idbDeviceRecords, memoryDeviceRecords, type DeviceRecords } from './device-records';

const isStoredJob = (value: unknown): value is StoredSendJob => {
  if (typeof value !== 'object' || value === null) return false;
  const row = value as Record<string, unknown>;
  return typeof row['id'] === 'string' && typeof row['createdAt'] === 'number' && Array.isArray(row['entries']) && typeof row['payload'] === 'object' && typeof row['language'] === 'string';
};

/** IndexedDB, un enregistrement par envoi. Indisponible ⇒ rejet, que la file avale. */
export function idbSendQueueStorage(factory: IDBFactory | undefined = typeof indexedDB === 'undefined' ? undefined : indexedDB): SendQueueStorage {
  if (factory === undefined) return memorySendQueueStorage();
  const rows = idbDeviceRows(factory, { prefix: SEND_ROWS_PREFIX, legacyKey: LEGACY_LIST_KEY, idOf: (row) => (isStoredJob(row) ? row.id : null) });
  return {
    load: async () => (await rows.list()).filter(isStoredJob),
    add: (job) => rows.add(job.id, job),
    update: (job) => rows.update(job.id, job),
    remove: rows.remove,
  };
}
