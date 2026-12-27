// Mock all heavy dependencies so the BackgroundJobsManager constructor
// doesn't try to connect to Redis, Prisma, or external services.
jest.mock('../../../jobs/cleanup-expired-tokens', () => ({
  CleanupExpiredTokens: jest.fn().mockImplementation(() => ({
    start: jest.fn(),
    stop: jest.fn(),
    runNow: jest.fn().mockResolvedValue(undefined),
  })),
}));

jest.mock('../../../jobs/unlock-accounts', () => ({
  UnlockAccountsJob: jest.fn().mockImplementation(() => ({
    start: jest.fn(),
    stop: jest.fn(),
    runNow: jest.fn().mockResolvedValue(undefined),
  })),
}));

jest.mock('../../../jobs/notification-digest', () => ({
  NotificationDigestJob: jest.fn().mockImplementation(() => ({
    start: jest.fn(),
    stop: jest.fn(),
    runNow: jest.fn().mockResolvedValue(undefined),
  })),
}));

jest.mock('../../../jobs/delivery-queue-cleanup', () => ({
  DeliveryQueueCleanupJob: jest.fn().mockImplementation(() => ({
    start: jest.fn(),
    stop: jest.fn(),
    runNow: jest.fn().mockResolvedValue(undefined),
  })),
}));

jest.mock('../../../jobs/mutation-log-cleanup', () => ({
  MutationLogCleanupJob: jest.fn().mockImplementation(() => ({
    start: jest.fn(),
    stop: jest.fn(),
    runNow: jest.fn().mockResolvedValue(undefined),
  })),
}));

jest.mock('../../../jobs/ban-expiry-sweep', () => ({
  BanExpirySweepJob: jest.fn().mockImplementation(() => ({
    start: jest.fn(),
    stop: jest.fn(),
    runNow: jest.fn().mockResolvedValue(undefined),
  })),
}));

jest.mock('../../../services/MagicLinkService', () => ({
  MagicLinkService: jest.fn().mockImplementation(() => ({})),
}));

jest.mock('../../../services/CacheStore', () => ({
  getCacheStore: jest.fn().mockReturnValue({}),
}));

/**
 * `cleanGeoCache` est ici parce que `startAll()` l'ORDONNANCE depuis #9239 :
 * ce double ne portait que le constructeur, et son absence faisait tomber
 * cinq cas sur `cleanGeoCache is not a function` — un double partiel d'un
 * module ne dit pas que l'appelant a tort, il dit que le double a vieilli.
 * Il rend 0 pour que la trace de l'ordonnanceur reste muette ici.
 */
jest.mock('../../../services/GeoIPService', () => ({
  GeoIPService: jest.fn().mockImplementation(() => ({})),
  cleanGeoCache: jest.fn(() => 0),
  // #9609 — `startAll()` charge la base géoIP locale au démarrage.
  warmGeoIpDatabase: jest.fn(() => Promise.resolve('loaded')),
}));

jest.mock('../../../services/RedisDeliveryQueue', () => ({
  RedisDeliveryQueue: jest.fn().mockImplementation(() => ({
    cleanup: jest.fn().mockResolvedValue(0),
  })),
}));

jest.mock('../../../utils/logger-enhanced', () => ({
  enhancedLogger: {
    child: () => ({
      info: jest.fn(),
      warn: jest.fn(),
      error: jest.fn(),
      debug: jest.fn(),
    }),
  },
}));

import { BackgroundJobsManager } from '../../../jobs/index';
import { BackupStatusCheckJob } from '../../../jobs/backup-status-check';
import { BanExpirySweepJob } from '../../../jobs/ban-expiry-sweep';
import { CleanupExpiredTokens } from '../../../jobs/cleanup-expired-tokens';
import { DeliveryQueueCleanupJob } from '../../../jobs/delivery-queue-cleanup';
import { MutationLogCleanupJob } from '../../../jobs/mutation-log-cleanup';
import { NotificationDigestJob } from '../../../jobs/notification-digest';
import { UnlockAccountsJob } from '../../../jobs/unlock-accounts';
import { announceBacklog, createAnnounceBacklog, useAnnounceBacklog } from '../../../services/achievements/announceBacklog';
import { cleanGeoCache } from '../../../services/GeoIPService';
import { setSharedNotificationService } from '../../../services/notifications/notification-service-registry';

const DOUBLED_JOBS = [CleanupExpiredTokens, UnlockAccountsJob, NotificationDigestJob, DeliveryQueueCleanupJob, MutationLogCleanupJob, BanExpirySweepJob] as unknown as readonly jest.Mock[];

type DoubledJob = { readonly start: jest.Mock; readonly stop: jest.Mock };

/** Les exemplaires que porte le dernier gestionnaire construit. */
const doubledJobs = (): readonly DoubledJob[] => DOUBLED_JOBS.map((job) => job.mock.results.at(-1)?.value as DoubledJob);

function makePrisma() {
  return {} as any;
}

function makeEmailService() {
  return {} as any;
}

describe('BackgroundJobsManager', () => {
  let manager: BackgroundJobsManager;

  beforeEach(() => {
    setSharedNotificationService({ createSystemNotification: jest.fn() } as never);
    manager = new BackgroundJobsManager(makePrisma(), makeEmailService());
  });

  it('#26132 — startAll passe la purge des jetons push, désarmée par défaut : elle compte et n’efface pas', () => {
    const prisma = makePrisma();
    const count = jest.fn(async () => 0);
    const deleteMany = jest.fn(async () => ({ count: 0 }));
    Object.assign(prisma, { pushToken: { count, deleteMany } });
    manager = new BackgroundJobsManager(prisma, makeEmailService());

    manager.startAll();
    manager.stopAll();

    expect(count).toHaveBeenCalledTimes(1);
    expect(deleteMany).not.toHaveBeenCalled();
  });

  it('#26558 — startAll redit les succès dont l’annonce a échoué', async () => {
    const createNotification = jest.fn(async () => ({}));
    setSharedNotificationService({ createSystemNotification: jest.fn(), createNotification } as never);
    useAnnounceBacklog(createAnnounceBacklog(() => null));
    await announceBacklog().record({ userId: 'u1', family: 'conversation.join.count', tier: 10, since: Date.now() });
    const prisma = Object.assign(makePrisma(), { user: { findUnique: jest.fn(async () => ({ systemLanguage: 'fr' })) } });
    manager = new BackgroundJobsManager(prisma, makeEmailService());

    manager.startAll();
    await new Promise((resolve) => setTimeout(resolve, 20));
    manager.stopAll();

    expect(createNotification).toHaveBeenCalledTimes(1);
    expect(await announceBacklog().pending()).toEqual([]);
  });

  it('un job qui refuse de s’arrêter n’empêche pas l’arrêt des suivants (#26468)', () => {
    manager.startAll();
    const [first, ...others] = doubledJobs();
    first.stop.mockImplementationOnce(() => { throw new Error('minuterie déjà partie'); });

    expect(() => manager.stopAll()).not.toThrow();

    others.forEach((job) => expect(job.stop).toHaveBeenCalledTimes(1));
  });

  it('stopAll ne laisse aucune minuterie derrière lui (#26468)', () => {
    jest.useFakeTimers();
    try {
      const before = jest.getTimerCount();
      manager = new BackgroundJobsManager(makePrisma(), makeEmailService());
      manager.startAll();
      expect(jest.getTimerCount()).toBeGreaterThan(before);
      manager.stopAll();
      expect(jest.getTimerCount()).toBe(before);
    } finally {
      jest.useRealTimers();
    }
  });

  it('un balayage plus long que son intervalle n’en laisse pas partir un second, puis reprend (#26468)', async () => {
    const pending: Array<() => void> = [];
    const findMany = jest.fn(() => new Promise((resolve) => pending.push(() => resolve([]))));
    const prisma = Object.assign(makePrisma(), { adminBroadcast: { findMany, updateMany: jest.fn() } });
    jest.useFakeTimers();
    try {
      manager = new BackgroundJobsManager(prisma, makeEmailService());
      manager.startAll();
      await jest.advanceTimersByTimeAsync(15 * 60_000);
      expect(findMany).toHaveBeenCalledTimes(1);

      pending.splice(0).forEach((finish) => finish());
      await jest.advanceTimersByTimeAsync(5 * 60_000);
      expect(findMany).toHaveBeenCalledTimes(2);
      manager.stopAll();
    } finally {
      jest.useRealTimers();
    }
  });

  it.each([
    ['on', 2],
    ['off', 0],
  ])('#17120 — la purge des adresses d’amis externes part au démarrage puis chaque heure, là seulement où le drapeau l’admet : %s', async (flag, passes) => {
    const previous = process.env.EXTERNAL_CONVERSATIONS;
    process.env.EXTERNAL_CONVERSATIONS = flag;
    const deleteMany = jest.fn(async (_args: unknown) => ({ count: 0 }));
    jest.useFakeTimers();
    manager = new BackgroundJobsManager(Object.assign(makePrisma(), { externalConversationPeer: { deleteMany } }), makeEmailService());
    try {
      manager.startAll();
      await jest.advanceTimersByTimeAsync(60 * 60 * 1000);
      expect(deleteMany).toHaveBeenCalledTimes(passes);
    } finally {
      manager.stopAll();
      jest.useRealTimers();
      if (previous === undefined) delete process.env.EXTERNAL_CONVERSATIONS;
      else process.env.EXTERNAL_CONVERSATIONS = previous;
    }
  });

  it('#26478 — startAll reprend les diffusions interrompues, et stopAll arrête le balayage', async () => {
    const prisma = makePrisma();
    const findMany = jest.fn(async () => []);
    Object.assign(prisma, { adminBroadcast: { findMany, updateMany: jest.fn() } });
    jest.useFakeTimers();
    try {
      manager = new BackgroundJobsManager(prisma, makeEmailService());
      manager.startAll();
      expect(findMany).toHaveBeenCalledTimes(1);
      await jest.advanceTimersByTimeAsync(5 * 60_000);
      expect(findMany).toHaveBeenCalledTimes(2);
      manager.stopAll();
      await jest.advanceTimersByTimeAsync(10 * 60_000);
      expect(findMany).toHaveBeenCalledTimes(2);
    } finally {
      jest.useRealTimers();
    }
  });

  it('#26093 — startAll arme la reprise des effacements du Kernel et stopAll la désarme', () => {
    const { KernelEraseResumeJob } = require('../../../jobs/kernel-erase-resume');
    const start = jest.spyOn(KernelEraseResumeJob.prototype, 'start').mockImplementation(() => undefined);
    const stop = jest.spyOn(KernelEraseResumeJob.prototype, 'stop').mockImplementation(() => undefined);
    manager = new BackgroundJobsManager(makePrisma(), makeEmailService());

    manager.startAll();
    manager.stopAll();

    expect(start).toHaveBeenCalledTimes(1);
    expect(stop).toHaveBeenCalledTimes(1);
    start.mockRestore();
    stop.mockRestore();
  });

  it('#21490 — startAll arme le balayage du Kernel et stopAll le désarme', () => {
    const { KernelSweepJob } = require('../../../jobs/kernel-sweep');
    const start = jest.spyOn(KernelSweepJob.prototype, 'start').mockImplementation(() => undefined);
    const stop = jest.spyOn(KernelSweepJob.prototype, 'stop').mockImplementation(() => undefined);
    manager = new BackgroundJobsManager(makePrisma(), makeEmailService());

    manager.startAll();
    manager.stopAll();

    expect(start).toHaveBeenCalledTimes(1);
    expect(stop).toHaveBeenCalledTimes(1);
    start.mockRestore();
    stop.mockRestore();
  });

  it('#13932 — startAll arme le rattrapage des cercles et stopAll le désarme', () => {
    const { RelationWeeklyJob } = require('../../../jobs/relation-weekly');
    const start = jest.spyOn(RelationWeeklyJob.prototype, 'start').mockImplementation(() => undefined);
    const stop = jest.spyOn(RelationWeeklyJob.prototype, 'stop').mockImplementation(() => undefined);
    manager = new BackgroundJobsManager(makePrisma(), makeEmailService());

    manager.startAll();
    manager.stopAll();

    expect(start).toHaveBeenCalledTimes(1);
    expect(stop).toHaveBeenCalledTimes(1);
    start.mockRestore();
    stop.mockRestore();
  });

  // ─── startAll() ──────────────────────────────────────────────────────────

  describe('startAll()', () => {
    it('starts all jobs', () => {
      manager.startAll();

      doubledJobs().forEach((job) => expect(job.start).toHaveBeenCalledTimes(1));
      manager.stopAll();
    });

    it('second startAll() call is a no-op (already-running guard)', () => {
      manager.startAll();
      manager.startAll(); // should warn, not start again

      doubledJobs().forEach((job) => expect(job.start).toHaveBeenCalledTimes(1));
      manager.stopAll();
    });

    /**
     * #9239 — l'ordonnancement de la purge du cache GeoIP est mesuré ICI, chez
     * son hôte, et pas seulement par la garde de source qui vérifie que
     * `cleanGeoCache()` a un appelant. Une garde de source dit qu'un appel
     * EXISTE dans l'arbre ; ce cas-ci dit qu'il est bien SUR le chemin de
     * `startAll()`, et il tombe si quelqu'un le déplace dans une branche
     * jamais prise.
     */
    /**
     * #9474 — la purge est un travail d'ENTRETIEN best-effort, et son rappel
     * est SYNCHRONE : un `throw` dedans n'a aucun `try/catch` englobant à
     * invoquer, parce que la pile d'un rappel de `setInterval` part de la
     * boucle d'événements et non de `startAll()`. Il devient une exception
     * non interceptée, et termine le processus — toute la passerelle tombée
     * pour une table de cache qui n'a pas pu se vider.
     *
     * Les deux voisins de cette méthode étaient déjà gardés (le balayage des
     * sessions par un `.catch`, les six jobs à classe chez eux) ; celui-ci ne
     * l'était pas. Les deux cas qui suivent sont calqués sur ceux que portait
     * `claude/brave-archimedes-ce1g42`, dont c'était la seule part que `dev`
     * n'avait pas reprise.
     */
    it('une levée de la purge GeoIP ne remonte pas — startAll() aboutit', () => {
      jest.mocked(cleanGeoCache).mockImplementationOnce(() => {
        throw new Error('geo purge boom');
      });

      expect(() => manager.startAll()).not.toThrow();
      doubledJobs().forEach((job) => expect(job.start).toHaveBeenCalledTimes(1));
      manager.stopAll();
    });

    it('le battement suivant a lieu APRÈS une levée — l’intervalle n’est pas perdu', () => {
      jest.useFakeTimers();
      try {
        jest.mocked(cleanGeoCache).mockClear();
        jest.mocked(cleanGeoCache).mockImplementationOnce(() => {
          throw new Error('geo purge boom');
        });

        manager.startAll();
        expect(cleanGeoCache).toHaveBeenCalledTimes(1);

        jest.advanceTimersByTime(10 * 60 * 1000);

        /* Le deuxième appel est la MESURE : un rappel qui lève sans garde
           n'arrive jamais là — le processus serait déjà tombé. */
        expect(cleanGeoCache).toHaveBeenCalledTimes(2);
        manager.stopAll();
      } finally {
        jest.useRealTimers();
      }
    });

    it('startAll() purge le cache GeoIP tout de suite, sans attendre le premier intervalle', () => {
      /* Le compteur se remet à zéro ICI, pas dans un `beforeEach` : trois cas
         de ce bloc appellent déjà `startAll()`, donc une assertion sur le
         compteur ABSOLU mesurerait l'état que ses voisins lui laissent, et
         rougirait au premier cas inséré avant elle. */
      jest.mocked(cleanGeoCache).mockClear();
      manager.startAll();
      expect(cleanGeoCache).toHaveBeenCalledTimes(1);
      manager.stopAll();
    });
  });

  // ─── stopAll() ───────────────────────────────────────────────────────────

  describe('stopAll()', () => {
    it('stops all jobs, which can then start again', () => {
      manager.startAll();
      manager.stopAll();

      doubledJobs().forEach((job) => expect(job.stop).toHaveBeenCalledTimes(1));

      manager.startAll();
      doubledJobs().forEach((job) => expect(job.start).toHaveBeenCalledTimes(2));
      manager.stopAll();
    });

    it('second stopAll() call is a no-op (not-running guard)', () => {
      manager.startAll();
      manager.stopAll();
      manager.stopAll(); // should warn, not stop again

      doubledJobs().forEach((job) => expect(job.stop).toHaveBeenCalledTimes(1));
    });

    it('stopAll() is a no-op when jobs were never started', () => {
      expect(() => manager.stopAll()).not.toThrow();
      doubledJobs().forEach((job) => expect(job.stop).not.toHaveBeenCalled());
    });
  });

  it('arme le contrôle de la sauvegarde nocturne quand BACKUP_STATUS_ALERTS_ENABLED=true, et le désarme à l’arrêt (#9668)', () => {
    const previous = process.env.BACKUP_STATUS_ALERTS_ENABLED;
    process.env.BACKUP_STATUS_ALERTS_ENABLED = 'true';
    const start = jest.spyOn(BackupStatusCheckJob.prototype, 'start');
    try {
      const mgr = new BackgroundJobsManager(makePrisma(), makeEmailService());
      mgr.startAll();
      const check = start.mock.contexts[0] as BackupStatusCheckJob;
      expect(check.isArmed()).toBe(true);
      mgr.stopAll();
      expect(check.isArmed()).toBe(false);
    } finally {
      start.mockRestore();
      if (previous === undefined) delete process.env.BACKUP_STATUS_ALERTS_ENABLED;
      else process.env.BACKUP_STATUS_ALERTS_ENABLED = previous;
    }
  });

  // ─── custom deliveryQueue parameter ──────────────────────────────────────

  it('accepts an optional deliveryQueue parameter', () => {
    const customQueue = { cleanup: jest.fn().mockResolvedValue(0) } as any;
    new BackgroundJobsManager(makePrisma(), makeEmailService(), customQueue);
    expect(DeliveryQueueCleanupJob).toHaveBeenLastCalledWith(customQueue);
  });
});
