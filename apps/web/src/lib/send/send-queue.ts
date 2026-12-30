import { changeDeviceRecords, idbDeviceRecords } from './device-records';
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
  readonly save: (jobs: readonly StoredSendJob[]) => Promise<void>;
};

export type QueuedSend = Pick<StoredSendJob, 'id' | 'viewerId' | 'entries' | 'payload' | 'labels'> & { readonly run: SendRun };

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
  /** Ceux qui partent en ce moment sans qu'une feuille les montre (#26814) — jamais ceux qui attendent le réseau. */
  readonly unattended: () => readonly QueuedSend[];
  /** Une feuille montre cet envoi ; à sa fermeture, appeler ce que ceci rend. */
  readonly attend: (id: string) => () => void;
  readonly subscribe: (listener: () => void) => () => void;
};

export function memorySendQueueStorage(initial: readonly StoredSendJob[] = []): SendQueueStorage & { readonly current: () => readonly StoredSendJob[] } {
  let rows = initial;
  return {
    load: async () => rows,
    save: async (jobs) => {
      rows = jobs;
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
  const live = new Map<string, QueuedSend>();
  const listeners = new Set<() => void>();
  let chain: Promise<void> = Promise.resolve();
  let writing: Promise<void> = Promise.resolve();
  let loaded: Promise<void> | null = null;
  let attempt = 0;
  let retryArmed = false;

  const notify = (): void => listeners.forEach((listener) => listener());

  /* Les écritures s'enchaînent, et attendent la PREMIÈRE lecture : un envoi fait avant elle n'efface jamais ceux de l'appareil. */
  const persist = (): void => {
    writing = writing
      .then(() => loadOnce())
      .then(
        () => params.storage.save([...stored.values()].sort((a, b) => a.createdAt - b.createdAt)).catch(() => undefined),
        () => undefined,
      );
  };

  /* Un envoi écrit sans compte (avant #10948 bis) ne se joue sous aucun : il quitte l'appareil. */
  function loadOnce(): Promise<void> {
    loaded ??= params.storage
      .load()
      .catch(() => [] as readonly StoredSendJob[])
      .then((rows) => {
        rows.filter((row) => hasOwner(row) && !stored.has(row.id)).forEach((row) => stored.set(row.id, row));
        if (rows.some((row) => !hasOwner(row))) persist();
      });
    return loaded;
  }

  const mine = (queued: QueuedSend): boolean => queued.viewerId === params.activeViewer();
  const activeJobs = (): readonly QueuedSend[] => [...live.values()].filter(mine);

  let attended: string | null = null;
  const isUnderway = ({ run }: QueuedSend): boolean => run.getState().phase !== 'done' && pendingKeysOf(run.getState()).length > 0;

  const settle = (id: string, run: SendRun, snapshot: SendRunSnapshot): void => {
    const job = stored.get(id);
    if (job === undefined) return;
    if (pendingKeysOf(run.getState()).length === 0) stored.delete(id);
    else stored.set(id, { ...job, snapshot });
    persist();
    notify();
  };

  /* Les envois FINIS ne restent en mémoire que le temps d'être lus : les plus récents, pas toute la session. */
  const prune = (): void => {
    const finished = [...live.values()].filter((queued) => !stored.has(queued.id) && pendingKeysOf(queued.run.getState()).length === 0);
    finished.slice(0, Math.max(0, finished.length - KEPT_FINISHED)).forEach((queued) => live.delete(queued.id));
  };

  const enqueue = (work: () => Promise<void>): Promise<void> => {
    const next = chain.then(work, work);
    chain = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  };

  const adopt = (job: StoredSendJob, ports: SendSheetPorts): QueuedSend => {
    const run = createSendRun({
      entries: job.entries,
      payload: job.payload,
      language: job.language,
      ports,
      ...(job.snapshot === undefined ? {} : { resume: job.snapshot }),
      onProgress: (snapshot) => settle(job.id, run, snapshot),
    });
    const queued: QueuedSend = { id: job.id, viewerId: job.viewerId, entries: job.entries, payload: job.payload, labels: job.labels, run };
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
  const replay = (queued: QueuedSend): Promise<void> =>
    enqueue(async () => {
      if (!mine(queued)) return;
      await queued.run.retryFailed();
      await queued.run.start();
    });

  /** Adopte les envois du compte actif que le stockage tient encore. */
  const wake = async (): Promise<void> => {
    await loadOnce();
    const viewer = params.activeViewer();
    if (viewer === null) return;
    const rows = [...stored.values()].filter((row) => row.viewerId === viewer && !live.has(row.id)).sort((a, b) => a.createdAt - b.createdAt);
    await Promise.all(rows.map(async (row) => adopt(row, await params.portsFor(row.language))));
    if (rows.length > 0) notify();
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
      stored.set(full.id, full);
      persist();
      const queued = adopt(full, ports);
      notify();
      void enqueue(() => queued.run.start()).then(armRetry);
      return queued;
    },
    resume: flush,
    flush,
    forget: async (viewerId) => {
      await loadOnce();
      [...stored.values()].filter((row) => row.viewerId === viewerId).forEach((row) => stored.delete(row.id));
      [...live.values()].filter((queued) => queued.viewerId === viewerId).forEach((queued) => live.delete(queued.id));
      persist();
      notify();
      await writing;
    },
    jobs: activeJobs,
    unattended: () => activeJobs().filter((queued) => queued.id !== attended && isUnderway(queued)),
    attend: (id) => {
      attended = id;
      notify();
      return () => {
        if (attended !== id) return;
        attended = null;
        notify();
      };
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
}

/** La liste des envois et leur avancement ; leur contenu est à côté, un enregistrement chacun. */
const STATES_KEY = 'send-queue';
const JOB_PREFIX = 'send-job:';
/** Avant #26826 : la liste entière, fichiers compris, en un seul enregistrement. */
const WHOLE_LIST_KEY = 'all';

export { SEND_QUEUE_DB_NAME, idbDeviceRecords, memoryDeviceRecords, type DeviceRecords } from './device-records';

const isStoredJob = (value: unknown): value is StoredSendJob => {
  if (typeof value !== 'object' || value === null) return false;
  const row = value as Record<string, unknown>;
  return typeof row['id'] === 'string' && typeof row['createdAt'] === 'number' && Array.isArray(row['entries']) && typeof row['payload'] === 'object' && typeof row['language'] === 'string';
};

type JobState = Pick<StoredSendJob, 'id' | 'snapshot'>;

const isJobState = (value: unknown): value is JobState => typeof value === 'object' && value !== null && typeof (value as { readonly id?: unknown }).id === 'string';

const rowsOf = async <T,>(value: Promise<unknown>, isRow: (row: unknown) => row is T): Promise<readonly T[]> => {
  const rows = await value;
  return Array.isArray(rows) ? rows.filter(isRow) : [];
};

/**
 * IndexedDB. Le contenu d'un envoi — ses fichiers — ne change jamais : il
 * s'écrit une fois, et un progrès n'écrit que l'avancement (#26826). Ce qui est
 * présent se lit dans la base et non en mémoire : un autre onglet peut l'avoir
 * effacé, et rien d'un envoi terminé ne doit y rester. Indisponible ⇒ rejet, que
 * la file avale.
 */
export function idbSendQueueStorage(factory: IDBFactory | undefined = typeof indexedDB === 'undefined' ? undefined : indexedDB): SendQueueStorage {
  if (factory === undefined) return memorySendQueueStorage();
  const records = idbDeviceRecords(factory);
  return {
    load: async () => {
      const states = await rowsOf(records.load(STATES_KEY), isJobState);
      const jobs = await Promise.all(states.map(async ({ id, snapshot }) => ({ ...((await records.load(`${JOB_PREFIX}${id}`)) as object | undefined), ...(snapshot === undefined ? {} : { snapshot }) })));
      const whole = await rowsOf(records.load(WHOLE_LIST_KEY), isStoredJob);
      return [...jobs.filter(isStoredJob), ...whole.filter(({ id }) => !states.some((state) => state.id === id))];
    },
    save: (jobs) =>
      changeDeviceRecords(factory, (present) => {
        const kept = new Set(jobs.map(({ id }) => `${JOB_PREFIX}${id}`));
        return [
          ...present.filter((key) => key.startsWith(JOB_PREFIX) && !kept.has(key)).map((key) => [key, undefined] as const),
          ...jobs.map(({ snapshot: _state, ...content }) => [`${JOB_PREFIX}${content.id}`, content] as const).filter(([key]) => !present.includes(key)),
          [STATES_KEY, jobs.length === 0 ? undefined : jobs.map(({ id, snapshot }) => ({ id, ...(snapshot === undefined ? {} : { snapshot }) }))],
          [WHOLE_LIST_KEY, undefined],
        ];
      }),
  };
}
