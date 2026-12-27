/**
 * LE RÉSUMÉ QUOTIDIEN (#26478) — un compte à la fois, une fois par jour et par personne, sans effacer ce que les
 * autres canaux ont écrit, et repris après un redémarrage.
 *
 * @jest-environment node
 */
import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';

jest.mock('../../../utils/logger-enhanced', () => ({
  enhancedLogger: { child: () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() }) },
}));

import { digestStore, digestWorld } from '../../helpers/digest-world';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

describe('ce que le résumé lit et écrit', () => {
  it('ne lit jamais les notifications de plus d’un compte à la fois, ni sans limite', async () => {
    const world = digestWorld({ accounts: ['ana', 'bob'] });
    world.notify('ana');
    world.notify('bob');

    await world.job().runNow();

    expect(world.sentTo().sort()).toEqual(['ana', 'bob']);
    const reads = world.prisma.notification.findMany.mock.calls.map(([args]) => ({ compte: args.where?.userId !== undefined, limite: args.take !== undefined }));
    expect(reads.length).toBeGreaterThan(0);
    expect(reads.filter(({ compte, limite }) => !compte || !limite)).toEqual([]);
  });

  it('un compte sans rien à annoncer ne coûte que la lecture de ses notifications', async () => {
    const world = digestWorld({ accounts: ['ana'] });
    world.notify('ana', { delivery: { emailSent: true, pushSent: true } });

    await world.job().runNow();

    expect(world.sent).toEqual([]);
    expect(world.prisma.notification.findMany).toHaveBeenCalledTimes(1);
    expect(world.prisma.user.findUnique).not.toHaveBeenCalled();
    expect(world.prisma.userPreferences.findFirst).not.toHaveBeenCalled();
  });

  it('au-delà d’une page, tout est compté et tout est marqué', async () => {
    const world = digestWorld({ accounts: ['ana'] });
    for (let n = 0; n < 1_203; n += 1) world.notify('ana');

    await world.job().runNow();

    expect(world.sent.map(({ unreadCount }) => unreadCount)).toEqual([1_203]);
    expect(world.rows.filter(({ delivery }) => delivery?.emailSent !== true)).toEqual([]);
  });

  it('un push livré PENDANT l’envoi reste noté : sans lui, la bannière ne se retirerait plus', async () => {
    const world = digestWorld({ accounts: ['ana'] });
    const row = world.notify('ana');
    world.hooks.send = () => {
      row.delivery = { ...row.delivery, pushSent: true };
      return { success: true };
    };

    await world.job().runNow();

    expect(row.delivery).toMatchObject({ emailSent: true, pushSent: true });
  });
});

describe('au plus un résumé par personne et par jour', () => {
  it('un envoi dont l’issue est inconnue n’est pas recommencé', async () => {
    const world = digestWorld({ accounts: ['ana'] });
    world.notify('ana');
    world.hooks.send = () => {
      throw new Error('connexion coupée après le dépôt');
    };

    await world.job().runNow();
    world.hooks.send = () => ({ success: true });
    await world.job().runNow();

    expect(world.sentTo()).toEqual(['ana']);
  });

  it('un envoi REFUSÉ laisse ses notifications à annoncer au résumé suivant', async () => {
    const world = digestWorld({ accounts: ['ana'] });
    const row = world.notify('ana');
    world.hooks.send = () => ({ success: false, error: 'refusé' });

    await world.job().runNow();
    expect(row.delivery).toMatchObject({ emailSent: false, pushSent: false });

    world.hooks.send = () => ({ success: true });
    await world.job().runNow();
    expect(world.sentTo()).toEqual(['ana', 'ana']);
    expect(row.delivery).toMatchObject({ emailSent: true });
  });

  it('une personne déjà écrite aujourd’hui ne l’est pas une seconde fois pour une notification arrivée depuis', async () => {
    const world = digestWorld({ accounts: ['ana'] });
    world.notify('ana');
    await world.job().runNow();
    world.notify('ana');

    await world.job().runNow();

    expect(world.sentTo()).toEqual(['ana']);
  });
});

describe('le jour se fait une fois, même après un redémarrage', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date('2026-12-25T17:58:00Z'));
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  it('un processus démarré APRÈS 18 h fait le résumé du jour resté à faire', async () => {
    jest.setSystemTime(new Date('2026-12-25T18:20:00Z'));
    const world = digestWorld({ accounts: ['ana'] });
    world.notify('ana');
    const job = world.job();

    job.start();
    await jest.advanceTimersByTimeAsync(10 * MINUTE);
    job.stop();

    expect(world.sentTo()).toEqual(['ana']);
  });

  it('avant 18 h, rien ne part ; ensuite une seule fois jusqu’au lendemain', async () => {
    const world = digestWorld({ accounts: ['ana'] });
    world.notify('ana');
    const job = world.job();

    job.start();
    await jest.advanceTimersByTimeAsync(MINUTE);
    expect(world.sent).toEqual([]);
    await jest.advanceTimersByTimeAsync(5 * HOUR);
    expect(world.sentTo()).toEqual(['ana']);
    world.notify('ana');
    await jest.advanceTimersByTimeAsync(24 * HOUR);
    job.stop();

    expect(world.sentTo()).toEqual(['ana', 'ana']);
  });

  it('deux passerelles : une seule écrit', async () => {
    const world = digestWorld({ accounts: ['ana', 'bob'] });
    world.notify('ana');
    world.notify('bob');
    const account = world.prisma.user.findUnique.getMockImplementation()!;
    world.prisma.user.findUnique.mockImplementation(async (args) => {
      await new Promise((resolve) => setTimeout(resolve, 1_000));
      return account(args);
    });
    const jobs = [world.job(), world.job()];

    jobs.forEach((job) => job.start());
    await jest.advanceTimersByTimeAsync(HOUR);
    jobs.forEach((job) => job.stop());

    expect(world.sentTo().sort()).toEqual(['ana', 'bob']);
  });

  it('un processus arrêté en route laisse la suite au suivant, sans réécrire à personne', async () => {
    const store = digestStore();
    const world = digestWorld({ accounts: ['ana', 'bob', 'cho'], store });
    ['ana', 'bob', 'cho'].forEach((id) => world.notify(id));
    const first = world.job();
    world.hooks.send = () => {
      first.stop();
      return { success: true };
    };

    first.start();
    await jest.advanceTimersByTimeAsync(HOUR);
    expect(world.sentTo()).toEqual(['ana']);

    world.hooks.send = () => ({ success: true });
    const second = world.job();
    second.start();
    await jest.advanceTimersByTimeAsync(HOUR);
    second.stop();

    expect(world.sentTo()).toEqual(['ana', 'bob', 'cho']);
  });

  it('un processus TUÉ en route : sa réservation expire, et le suivant reprend sans réécrire à personne', async () => {
    const store = digestStore();
    const world = digestWorld({ accounts: ['ana', 'bob'], store });
    ['ana', 'bob'].forEach((id) => world.notify(id));
    const killed = world.job();
    world.hooks.send = ({ to }) => (to.startsWith('ana') ? { success: true } : new Promise(() => undefined));

    killed.start();
    await jest.advanceTimersByTimeAsync(10 * MINUTE);
    expect(world.sentTo()).toEqual(['ana', 'bob']);

    const [key] = [...store.entries.keys()];
    const lease = store.setnxStrict.mock.calls[0]![2];
    expect(lease).toBeLessThanOrEqual(30 * 60);
    store.entries.delete(key!);
    world.hooks.send = () => ({ success: true });
    const next = world.job();
    next.start();
    await jest.advanceTimersByTimeAsync(HOUR);
    [killed, next].forEach((job) => job.stop());

    // L'issue de l'envoi à Bob est inconnue : au doute, il n'est pas réécrit.
    expect(world.sentTo()).toEqual(['ana', 'bob']);
  });

  it('un magasin muet ne donne pas la réservation : on réessaie, on n’écrit pas dans le doute', async () => {
    const world = digestWorld({ accounts: ['ana'] });
    world.notify('ana');
    world.store.setnxStrict.mockRejectedValueOnce(new Error('Redis muet'));
    const job = world.job();

    job.start();
    await jest.advanceTimersByTimeAsync(6 * MINUTE);
    expect(world.store.setnxStrict).toHaveBeenCalledTimes(1);
    expect(world.sent).toEqual([]);
    await jest.advanceTimersByTimeAsync(7 * MINUTE);
    job.stop();

    expect(world.sentTo()).toEqual(['ana']);
  });

  it('un résumé plus long que sa réservation la garde : l’autre passerelle ne le commence pas', async () => {
    jest.setSystemTime(new Date('2026-12-25T18:00:00Z'));
    const accounts = Array.from({ length: 30 }, (_, n) => `compte${String(n).padStart(2, '0')}`);
    const world = digestWorld({ accounts });
    accounts.forEach((id) => world.notify(id));
    world.hooks.send = () => new Promise((resolve) => setTimeout(() => resolve({ success: true }), MINUTE));

    const first = world.job().runIfDue();
    await jest.advanceTimersByTimeAsync(20 * MINUTE);
    expect(await world.job().runIfDue()).toBe(false);
    await jest.advanceTimersByTimeAsync(20 * MINUTE);

    expect(await first).toBe(true);
    expect(world.sentTo()).toEqual(accounts);
  });

  it('une base illisible ne fait pas perdre le jour : la réservation est rendue', async () => {
    const world = digestWorld({ accounts: ['ana'] });
    world.notify('ana');
    world.prisma.user.findMany.mockRejectedValueOnce(new Error('base injoignable'));
    const job = world.job();

    job.start();
    await jest.advanceTimersByTimeAsync(HOUR);
    job.stop();

    expect(world.sentTo()).toEqual(['ana']);
  });
});
