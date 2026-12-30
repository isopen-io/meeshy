import { whileHeld } from '@/lib/api/identity-bound';

import { acrossTabs, within, type AcrossTabs, type Turn } from './across-tabs';
import { idbDeviceLeases, idbDeviceRows, type DeviceLeases, type RowState } from './device-records';
import { retryLater, type Schedule } from './retry-later';
import { further, revisionOf, type SendProgress } from './send-further';
import type { SendPayload, SendPlanEntry } from './send-sheet-plan';
import { createSendRun, isCancelled, pendingKeysOf, type SendEngine, type SendRun, type SendRunSnapshot, type SendSheetPorts } from './send-sheet-run';
import { sendTalk, type SendChannel, type SendWord } from './send-tabs-channel';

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
 * **Une ligne par envoi, et une pour son avancement** (#8682, #26826) : deux onglets partagent la file de
 * l'appareil, et chacun n'écrit que les siens. Un envoi ne se joue que sous SON
 * verrou (`across-tabs.ts`), relu sur l'appareil une fois le verrou pris : ce
 * qu'un autre onglet a fait avancer repart de là, ce qu'il a mené à bout ou
 * effacé avec son compte quitte aussi cette mémoire.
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
  /** Monte à chaque progrès : entre deux onglets, l'instantané le plus avancé gagne (#8682). */
  readonly revision?: number;
};

export type SendQueueStorage = {
  readonly load: () => Promise<readonly StoredSendJob[]>;
  readonly add: (job: StoredSendJob) => Promise<void>;
  /** N'écrit que si l'envoi est ENCORE rangé : un autre onglet a pu l'effacer. */
  readonly update: (job: StoredSendJob) => Promise<void>;
  readonly remove: (ids: readonly string[]) => Promise<void>;
  /** Le verrou de repli, quand l'appareil sait en tenir un. */
  readonly leases?: DeviceLeases;
};

export type QueuedSend = Pick<StoredSendJob, 'id' | 'viewerId' | 'entries' | 'payload' | 'labels'> & { readonly run: SendRun };

/** Un envoi adopté, et le compte pour qui ses ports parlent. */
type LiveSend = QueuedSend & { readonly owner: SendSheetPorts['owner']; readonly engine: SendEngine };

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

export { SEND_RETRY_DELAYS_MS } from './retry-later';

const randomId = (): string =>
  typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function' ? crypto.randomUUID() : `job-${Date.now()}-${Math.random().toString(36).slice(2)}`;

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
  readonly schedule?: Schedule;
  /** Un envoi à la fois entre les onglets — `navigator.locks`, sinon le bail du stockage. */
  readonly acrossTabs?: AcrossTabs;
  /** Ce que les onglets se disent sans attendre une relecture (#26881). */
  readonly channel?: SendChannel | undefined;
}): SendQueue {
  const now = params.now ?? Date.now;
  const newId = params.newId ?? randomId;
  const later = retryLater(() => void flush(), params.schedule);
  const exclusively = params.acrossTabs ?? acrossTabs(params.storage.leases === undefined ? {} : { leases: params.storage.leases });
  const stored = new Map<string, StoredSendJob>();
  const live = new Map<string, LiveSend>();
  /** Les envois vus sur l'appareil, et ceux que cet onglet en a retirés. */
  const onDevice = new Set<string>();
  const removed = new Set<string>();
  const listeners = new Set<() => void>();
  const turns = new Map<string, Promise<void>>();
  /** Le tour de chaque envoi qui se joue ici, et ceux qu'un autre onglet a repris : l'appareil en sait plus que nous. */
  const playing = new Map<string, Turn>();
  const takenOver = new Set<string>();
  /** Une annulation y est arrivée trop tard : leur fin se dit à l'onglet qui l'avait demandée. */
  const disputed = new Set<string>();
  const talk = sendTalk(params.channel);
  let playedElsewhere = false;
  let chain: Promise<void> = Promise.resolve();
  let writing: Promise<void> = Promise.resolve();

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

  /** Mené à bout, ou effacé, par un autre onglet. */
  const drop = (id: string): void => {
    stored.delete(id);
    live.delete(id);
    removed.add(id);
  };

  /* L'appareil fait foi. Un envoi écrit sans compte (avant #10948 bis) ne se joue sous aucun : il le quitte. */
  const reconcile = async (): Promise<void> => {
    const rows = await params.storage.load().catch(() => null);
    if (rows === null) return;
    void remove(rows.filter((row) => !hasOwner(row)).map((row) => row.id));
    const present = new Set(rows.map((row) => row.id));
    [...stored.keys()].filter((id) => onDevice.has(id) && !present.has(id)).forEach(drop);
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

  let attended: string | null = null;
  const isUnderway = ({ run }: QueuedSend): boolean => run.getState().phase !== 'done' && pendingKeysOf(run.getState()).length > 0;

  const tellProgress = (id: string, engine: SendEngine): void =>
    talk.tell({ kind: 'progress', id, progress: { snapshot: engine.snapshot(), revision: stored.get(id)?.revision ?? (stored.has(id) ? 0 : Number.MAX_SAFE_INTEGER) } });

  /** Toujours à nous, et au compte actif : se redemande après chaque attente, un oubli a pu passer. */
  const stillMine = (queued: LiveSend): boolean => live.get(queued.id) === queued && mine(queued) && queued.owner?.held() !== false;

  /** Un fichier annulé ailleurs : sa montée s'arrête ici, les autres continuent. Déjà parti, l'autre onglet l'apprend. */
  const hearWithdrawn = (queued: LiveSend, { indexes, written, all }: Extract<SendWord, { kind: 'withdrawn' }>): void => {
    const { id, engine } = queued;
    indexes.forEach(engine.withdraw);
    const { arrived } = engine.getState();
    if (!written || !indexes.some((index) => arrived.includes(index))) return;
    if (stored.has(id)) disputed.add(id);
    void write(async () => {
      /* Seule l'annulation de tous ses fichiers se défait : une ligne absente pour une autre raison le reste. */
      if (!all) return;
      const rows = await params.storage.load();
      const job = stored.get(id);
      if (job !== undefined && stillMine(queued) && !rows.some((row) => row.id === id)) await params.storage.add(job);
    }).then(() => (stillMine(queued) ? tellProgress(id, engine) : undefined));
  };

  /** L'onglet qui envoie avait déjà fait partir ce qu'on croyait annulé : on dit ce qu'il dit. */
  const hearProgress = async (queued: LiveSend, progress: SendProgress): Promise<void> => {
    const { id, engine } = queued;
    const held = stored.get(id);
    const state = engine.getState();
    const playingHere = Object.values(state.statuses).some((status) => status.state === 'sending');
    const waiting = isCancelled(state) || pendingKeysOf(state).length > 0;
    if (progress.snapshot === undefined || playingHere || !waiting || (held !== undefined && revisionOf(progress) < revisionOf(held))) return;
    engine.restore(progress.snapshot);
    if (pendingKeysOf(engine.getState()).length === 0) void remove([id]);
    else {
      if (held !== undefined) stored.set(id, { ...held, ...progress });
      removed.delete(id);
      await readDevice();
      if (!stillMine(queued)) return;
      later.arm();
    }
    notify();
  };

  const settle = (id: string, engine: SendEngine, snapshot: SendRunSnapshot): void => {
    const job = stored.get(id);
    if (job === undefined || live.get(id)?.engine !== engine) return;
    if (pendingKeysOf(engine.getState()).length === 0) {
      void remove([id]);
      if (disputed.delete(id)) tellProgress(id, engine);
    }
    else if (!takenOver.has(id)) {
      /* Annuler un fichier ne fait pas avancer l'envoi : l'onglet qui le joue garde le dernier mot sur ce qui est parti. */
      const steps = snapshot.withdrawn?.length === job.snapshot?.withdrawn?.length ? 1 : 0;
      const progressed = { ...job, snapshot, revision: revisionOf(job) + steps };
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

  /**
   * SOUS LE VERROU, l'appareil dit où en est l'envoi. Encore jamais écrit, ou retiré d'ici même : la mémoire suffit.
   * Rend `false` quand il n'y a plus rien à jouer.
   */
  const caughtUp = async (queued: LiveSend): Promise<boolean> => {
    const { id } = queued;
    /* Un envoi qui attend encore sans être rangé est celui d'un autre onglet : il n'y a rien à jouer d'ici. */
    if (!stored.has(id)) return pendingKeysOf(queued.run.getState()).length === 0;
    if (!onDevice.has(id)) return true;
    const rows = await within<readonly StoredSendJob[] | null>(params.storage.load(), null);
    const held = stored.get(id);
    if (live.get(id) !== queued) return false;
    if (rows === null || held === undefined) return true;
    const row = rows.find((candidate) => candidate.id === id);
    if (row === undefined) {
      drop(id);
      notify();
      return false;
    }
    const ahead: SendProgress = takenOver.has(id) ? row : further(held, row);
    if (ahead !== held && ahead.snapshot !== undefined) {
      stored.set(id, { ...row, snapshot: ahead.snapshot, revision: revisionOf(ahead) });
      queued.engine.restore(ahead.snapshot);
    }
    takenOver.delete(id);
    return true;
  };

  /* Le compte parti, son tour finit : la réponse qu'il attendait ne se règle jamais, et la file est à tous (#8682). */
  const playAlone = (queued: LiveSend, work: () => Promise<void>): Promise<void> => {
    const gone = (): boolean => queued.owner?.held() === false || live.get(queued.id) !== queued;
    const turn = async (): Promise<void> => {
      if (gone()) return;
      const played = await exclusively(`meeshy.send:${queued.id}`, async (lock) => {
        if (!(await caughtUp(queued)) || gone()) return;
        playing.set(queued.id, lock);
        await whileHeld(work(), queued.owner);
        /* Le verrou ne se rend qu'une fois le progrès écrit : le suivant le lit. */
        await within(writing, undefined);
      });
      if (!played) playedElsewhere = true;
    };
    const next = (turns.get(queued.id) ?? Promise.resolve()).then(turn, turn);
    turns.set(queued.id, next);
    const finished = (): void => {
      if (turns.get(queued.id) === next) turns.delete(queued.id);
    };
    void next.then(finished, finished);
    return next;
  };

  const enqueue = (queued: LiveSend, work: () => Promise<void>): Promise<void> => {
    const turn = (): Promise<void> => playAlone(queued, work);
    const next = chain.then(turn, turn);
    chain = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  };

  const adopt = (job: StoredSendJob, ports: SendSheetPorts): LiveSend => {
    const engine = createSendRun({
      entries: job.entries,
      payload: job.payload,
      language: job.language,
      ports,
      ...(job.snapshot === undefined ? {} : { resume: job.snapshot }),
      onProgress: (snapshot) => settle(job.id, engine, snapshot),
      ours: async () => {
        const mine = await (playing.get(job.id)?.ours() ?? true);
        if (!mine) takenOver.add(job.id);
        return mine;
      },
    });
    /* « Réessayer », depuis la feuille, prend le même verrou que la file. */
    const run: SendRun = {
      ...engine,
      start: () => playAlone(queued, engine.start),
      retry: (key) => playAlone(queued, () => engine.retry(key)),
      retryFailed: () => playAlone(queued, engine.retryFailed),
      withdraw: (index) => {
        if (!engine.withdraw(index)) return false;
        const state = engine.getState();
        const word = { kind: 'withdrawn', id: job.id, indexes: state.withdrawn, all: isCancelled(state) } as const;
        talk.tell({ ...word, written: false });
        void within(writing, undefined).then(() => (live.get(job.id) === queued ? talk.tell({ ...word, written: true }) : undefined));
        return true;
      },
    };
    const queued: LiveSend = { id: job.id, viewerId: job.viewerId, entries: job.entries, payload: job.payload, labels: job.labels, run, engine, owner: ports.owner };
    live.set(job.id, queued);
    return queued;
  };

  const armRetry = (): void => {
    if (playedElsewhere || activeJobs().some((queued) => replayableFailure(queued.run))) later.arm();
    else later.calm();
    playedElsewhere = false;
  };

  /** Rejoue un envoi du compte actif : les échecs rejouables et la file d'abord, puis ce qui n'a jamais été joué. */
  const replay = (queued: LiveSend): Promise<void> =>
    enqueue(queued, async () => {
      if (!mine(queued)) return;
      await queued.engine.retryFailed();
      await queued.engine.start();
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

  const dropLive = (viewerId: string): void => [...live.values()].filter((queued) => queued.viewerId === viewerId).forEach((queued) => live.delete(queued.id));

  /* L'appareil a le dernier mot sur ce qui s'efface : un envoi retiré d'ici a pu y être remis par un autre onglet. */
  const erase = async (viewerId: string): Promise<void> => {
    const ofViewer = (rows: Iterable<StoredSendJob>): readonly string[] => [...rows].filter((row) => row.viewerId === viewerId).map((row) => row.id);
    dropLive(viewerId);
    await readDevice();
    dropLive(viewerId);
    void remove(ofViewer(stored.values()));
    notify();
    await write(async () => params.storage.remove(ofViewer(await params.storage.load())));
  };

  talk.listen((word) => {
    if (word.kind === 'forgotten') {
      void erase(word.viewerId);
      return;
    }
    const queued = live.get(word.id);
    if (queued === undefined || !stillMine(queued)) return;
    if (word.kind === 'withdrawn') hearWithdrawn(queued, word);
    else void hearProgress(queued, word.progress);
  });

  return {
    submit: (job, ports) => {
      prune();
      const full: StoredSendJob = { ...job, id: newId(), createdAt: now() };
      add(full);
      const queued = adopt(full, ports);
      notify();
      void enqueue(queued, queued.engine.start).then(armRetry);
      return queued;
    },
    resume: flush,
    flush,
    forget: (viewerId) => {
      talk.tell({ kind: 'forgotten', viewerId });
      return erase(viewerId);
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

const SEND_ROWS_PREFIX = 'send:';
const SEND_STATES_PREFIX = 'send-state:';
/** La liste entière sous une seule clé, telle qu'on l'écrivait avant #8682. */
const LEGACY_LIST_KEY = 'all';
/** Le rangement de #26826 : les avancements sous une clé, un contenu par envoi. */
const LEGACY_SPLIT = { listKey: 'send-queue', prefix: 'send-job:' };

export { SEND_QUEUE_DB_NAME, idbDeviceRecords, memoryDeviceRecords, type DeviceRecords } from './device-records';

const isStoredJob = (value: unknown): value is StoredSendJob => {
  if (typeof value !== 'object' || value === null) return false;
  const row = value as Record<string, unknown>;
  return typeof row['id'] === 'string' && typeof row['createdAt'] === 'number' && Array.isArray(row['entries']) && typeof row['payload'] === 'object' && typeof row['language'] === 'string';
};

const progressOf = (value: unknown): SendProgress => {
  const { snapshot, revision } = (typeof value === 'object' && value !== null ? value : {}) as SendProgress;
  return { ...(snapshot === undefined ? {} : { snapshot }), ...(revision === undefined ? {} : { revision }) };
};

/** Le contenu d'un envoi — ses fichiers — ne change jamais : il s'écrit une fois, et un progrès n'écrit que l'avancement (#26826). */
const SEND_STATE: RowState = {
  prefix: SEND_STATES_PREFIX,
  split: (row) => {
    const { snapshot: _snapshot, revision: _revision, ...content } = row as StoredSendJob;
    return { content, state: progressOf(row) };
  },
  join: (content, state) => ({ ...(content as object), ...progressOf(state) }),
  merge: (held, next) => further(progressOf(held), progressOf(next)),
};

/** IndexedDB, un enregistrement par envoi et un pour son avancement. Indisponible ⇒ rejet, que la file avale. */
export function idbSendQueueStorage(factory: IDBFactory | undefined = typeof indexedDB === 'undefined' ? undefined : indexedDB): SendQueueStorage {
  if (factory === undefined) return memorySendQueueStorage();
  const rows = idbDeviceRows(factory, { prefix: SEND_ROWS_PREFIX, legacyKey: LEGACY_LIST_KEY, legacySplit: LEGACY_SPLIT, state: SEND_STATE, idOf: (row) => (isStoredJob(row) ? row.id : null) });
  return {
    load: async () => (await rows.list()).filter(isStoredJob),
    add: (job) => rows.add(job.id, job),
    update: (job) => rows.update(job.id, job),
    remove: rows.remove,
    leases: idbDeviceLeases(factory),
  };
}
