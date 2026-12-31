/**
 * #23426 — un Bring qui sonne reste retrouvable par un blocage même si Redis évince sa paire.
 *
 * La production tourne en `volatile-lru` : toute clé qui porte une durée de vie est évictable, et
 * `bring:pair:<from>:<to>` comme l'état par identifiant en portent une (la fenêtre de sonnerie). Un
 * blocage qui ne retrouvait le Bring que par sa paire ne trouvait rien, et la sonnerie durait jusqu'à
 * `expiresAt`. Le registre des Brings vivants de chaque destinataire n'a PAS de durée de vie : il
 * n'est pas évictable, et chaque arrêt, retrait ou nouvel envoi en retire ce qui est fini.
 *
 * @jest-environment node
 */
import { describe, it, expect } from '@jest/globals';
import { sendBring, stopBring, stopBringsOnBlock, stopBringsOnReceptionCut, type BringDeps } from '../../../../services/bring/bringService';
import { memoryBringRecipients } from '../../../../services/bring/bringRecipients';
import { AUTRE, MOI, NOW, TIERS, lien } from '../../../helpers/relation-app';

const user = (id: string) => ({
  id, isActive: true, deletedAt: null, deactivatedAt: null, timezone: null, birthDate: null, displayName: 'X', username: 'x', avatar: null,
  systemLanguage: 'fr', regionalLanguage: null, customDestinationLanguage: null, deviceLocale: null,
});

const redisOnly = () => {
  const m = new Map<string, string>();
  return {
    store: m,
    get: async () => null,
    getStrict: async (k: string) => m.get(k) ?? null,
    set: async (k: string, v: string) => { m.set(k, v); },
    setStrict: async (k: string, v: string) => { m.set(k, v); },
    setnx: async (k: string, v: string) => { if (m.has(k)) return false; m.set(k, v); return true; },
    setnxStrict: async (k: string, v: string) => { if (m.has(k)) return false; m.set(k, v); return true; },
    swapStrict: async (k: string, v: string) => { const old = m.get(k) ?? null; m.set(k, v); return old; },
    swapUnlessStrict: async (k: string, v: string, keep: readonly string[]) => { const old = m.get(k) ?? null; if (old !== null && keep.includes(old)) return old; m.set(k, v); return old; },
    advanceStrict: async (k: string, from: string, to: string) => { if (m.get(k) !== from) return false; m.set(k, to); return true; },
    del: async (k: string) => { m.delete(k); },
    delStrict: async (k: string) => { m.delete(k); },
  };
};

function world(options: { readonly receives?: boolean } = {}) {
  let now = NOW.getTime();
  const emits: string[] = [];
  const pushes: string[] = [];
  const cache = redisOnly();
  const recipients = memoryBringRecipients(() => now);
  const deps: BringDeps = {
    prisma: {
      user: { findUnique: async (a: { where: { id: string } }) => user(a.where.id), findFirst: async () => null },
      userRelation: { findUnique: async () => lien('CLOSE', 'CLOSE') },
      friendRequest: { findFirst: async () => null, findMany: async () => [] },
      relationFeatureSetting: { findUnique: async () => ({ bringBlockedAt: null }) },
      userPreferences: { findUnique: async () => (options.receives === false ? { notification: { bringEnabled: false } } : null) },
    } as never,
    cache,
    recipients,
    quota: { consume: async () => ({ remaining: 2, exceeded: false }), release: async () => undefined },
    thresholds: { bring: { perDay: { FRIEND: 1, CLOSE: 3, BLOOD: 30, ATOM: null } } } as never,
    io: { to: (room: string) => ({ emit: (ev: string) => { emits.push(`${room}:${ev}`); } }) } as never,
    push: { sendToUser: async (p: { userId?: string; type?: string }) => { pushes.push(String(p.type ?? 'push')); return []; } } as never,
    now: () => new Date(now),
    criticalAlerts: false,
    enabled: true,
    report: () => undefined,
  };
  /** Ce que `volatile-lru` peut prendre : toute clé Bring à durée de vie, l'index des expéditeurs compris. */
  const evictEverythingWithATtl = () => [...cache.store.keys()].filter((k) => k.startsWith('bring:')).forEach((k) => cache.store.delete(k));
  return {
    deps,
    emits,
    pushes,
    recipients,
    evictEverythingWithATtl,
    advance: (ms: number) => { now += ms; },
  };
}

const stoppedIn = (emits: readonly string[], who: string) => emits.filter((e) => e === `user:${who}:bring:stopped`);

describe('#23426 — un blocage arrête un Bring dont Redis a évincé la paire', () => {
  it('le destinataire bloque l’expéditeur après l’éviction de la paire, de l’état et de la phase ⇒ la sonnerie s’arrête chez lui', async () => {
    const w = world();
    expect(await sendBring(w.deps, MOI, AUTRE)).toMatchObject({ ok: true, status: 201 });
    w.evictEverythingWithATtl();

    await stopBringsOnBlock(w.deps, { blockerId: AUTRE, blockedId: MOI, scope: 'user' });

    expect(stoppedIn(w.emits, AUTRE)).toHaveLength(1);
    expect(w.pushes.length).toBeGreaterThan(1);
  });

  it('le bloqué n’en apprend rien : aucun arrêt vers l’expéditeur bloqué', async () => {
    const w = world();
    await sendBring(w.deps, MOI, AUTRE);
    w.evictEverythingWithATtl();

    await stopBringsOnBlock(w.deps, { blockerId: AUTRE, blockedId: MOI, scope: 'user' });

    expect(stoppedIn(w.emits, MOI)).toEqual([]);
  });

  it('bloquer le seul Bring (portée « bring ») le retrouve aussi', async () => {
    const w = world();
    await sendBring(w.deps, MOI, AUTRE);
    w.evictEverythingWithATtl();

    await stopBringsOnBlock(w.deps, { blockerId: AUTRE, blockedId: MOI, scope: 'bring' });

    expect(stoppedIn(w.emits, AUTRE)).toHaveLength(1);
  });

  it('couper « Recevoir des Bring » retrouve aussi un Bring dont l’index et la paire ont été évincés', async () => {
    const w = world({ receives: false });
    await sendBring({ ...w.deps, prisma: world().deps.prisma }, MOI, AUTRE);
    w.evictEverythingWithATtl();

    await stopBringsOnReceptionCut(w.deps, AUTRE);

    expect(stoppedIn(w.emits, AUTRE)).toHaveLength(1);
  });

  it('un Bring ÉCHU n’est pas rejoué : après `expiresAt`, le blocage n’annonce rien', async () => {
    const w = world();
    await sendBring(w.deps, MOI, AUTRE);
    w.evictEverythingWithATtl();
    w.advance(10 * 60_000);

    await stopBringsOnBlock(w.deps, { blockerId: AUTRE, blockedId: MOI, scope: 'user' });

    expect(w.emits.filter((e) => e.endsWith(':bring:stopped'))).toEqual([]);
  });

  it('un Bring déjà arrêté sort du registre : un blocage ultérieur, paire évincée, ne le réannonce pas', async () => {
    const w = world();
    const sent = await sendBring(w.deps, MOI, AUTRE);
    if (!sent.ok) throw new Error('envoi refusé');
    const stopped = await stopBring({ ...w.deps, cache: { ...w.deps.cache, get: w.deps.cache.getStrict } }, AUTRE, sent.data.bringId);
    expect(stopped).toMatchObject({ ok: true });
    const before = w.emits.length;
    w.evictEverythingWithATtl();

    await stopBringsOnBlock(w.deps, { blockerId: AUTRE, blockedId: MOI, scope: 'user' });

    expect(w.emits.slice(before)).toEqual([]);
    expect(await w.recipients.pinned(AUTRE, MOI)).toEqual([]);
  });

  it('un envoi retiré avant de sonner (quota) ne reste pas au registre', async () => {
    const w = world();
    const out = await sendBring({ ...w.deps, quota: { consume: async () => ({ remaining: 0, exceeded: true }), release: async () => undefined } }, MOI, AUTRE);

    expect(out).toMatchObject({ ok: false, status: 429 });
    expect(await w.recipients.pinned(AUTRE, MOI)).toEqual([]);
  });

  it('un registre injoignable ne laisse pas sonner : BRING_UNAVAILABLE, rien de posé', async () => {
    const w = world();
    const out = await sendBring({ ...w.deps, recipients: { ...w.recipients, pin: async () => { throw new Error('OOM'); } } }, MOI, AUTRE);

    expect(out).toMatchObject({ ok: false, code: 'BRING_UNAVAILABLE' });
    expect(w.emits).toEqual([]);
  });

  it('le registre ne mêle pas deux expéditeurs : bloquer l’un laisse sonner l’autre', async () => {
    const w = world();
    await sendBring(w.deps, MOI, AUTRE);
    await sendBring(w.deps, TIERS, AUTRE);
    w.evictEverythingWithATtl();

    await stopBringsOnBlock(w.deps, { blockerId: AUTRE, blockedId: MOI, scope: 'user' });

    expect(stoppedIn(w.emits, AUTRE)).toHaveLength(1);
    expect(await w.recipients.pinned(AUTRE, TIERS)).toHaveLength(1);
  });

  it('une paire évincée laisse un second appui créer un second Bring : le blocage arrête LES DEUX', async () => {
    const w = world();
    const first = await sendBring(w.deps, MOI, AUTRE);
    w.evictEverythingWithATtl();
    const second = await sendBring(w.deps, MOI, AUTRE);
    if (!first.ok || !second.ok) throw new Error('envoi refusé');
    expect(second.data.bringId).not.toBe(first.data.bringId);

    const stops: string[] = [];
    const io = { to: (room: string) => ({ emit: (ev: string, data: { bringId: string }) => { if (ev === 'bring:stopped') stops.push(`${room}:${data.bringId}`); } }) };
    await stopBringsOnBlock({ ...w.deps, io: io as never }, { blockerId: AUTRE, blockedId: MOI, scope: 'user' });

    expect(stops.sort()).toEqual([`user:${AUTRE}:${first.data.bringId}`, `user:${AUTRE}:${second.data.bringId}`].sort());
  });

  it('un retrait dont le registre ne répond pas le DIT au journal', async () => {
    const w = world();
    const reports: string[] = [];
    const deps = {
      ...w.deps,
      quota: { consume: async () => ({ remaining: 0, exceeded: true }), release: async () => undefined },
      recipients: { ...w.recipients, unpin: async () => { throw new Error('redis'); } },
      report: (message: string) => { reports.push(message); },
    };

    await sendBring(deps, MOI, AUTRE);

    expect(reports).toContain('Bring pin not removed');
  });
});

describe('#23426 — le registre des Brings vivants, en mémoire', () => {
  it('rend l’état épinglé tant qu’il n’est pas échu, puis plus rien', async () => {
    let now = NOW.getTime();
    const index = memoryBringRecipients(() => now);
    await index.pin({ toUserId: AUTRE, fromUserId: MOI, bringId: 'a', expiresAtMs: now + 60_000, state: '{"bringId":"a"}' });

    expect(await index.pinned(AUTRE, MOI)).toEqual(['{"bringId":"a"}']);
    now += 61_000;
    expect(await index.pinned(AUTRE, MOI)).toEqual([]);
  });

  it('`unpin` ne retire que le Bring nommé : un autre Bring de la même paire reste', async () => {
    const index = memoryBringRecipients(() => NOW.getTime());
    await index.pin({ toUserId: AUTRE, fromUserId: MOI, bringId: 'ancien', expiresAtMs: NOW.getTime() + 60_000, state: '{"bringId":"ancien"}' });
    await index.pin({ toUserId: AUTRE, fromUserId: MOI, bringId: 'neuf', expiresAtMs: NOW.getTime() + 60_000, state: '{"bringId":"neuf"}' });

    await index.unpin(AUTRE, MOI, 'ancien');

    expect(await index.pinned(AUTRE, MOI)).toEqual(['{"bringId":"neuf"}']);
  });

  it('les expéditeurs épinglés comptent dans `senders`, même sans l’index à durée de vie', async () => {
    const index = memoryBringRecipients(() => NOW.getTime());
    await index.pin({ toUserId: AUTRE, fromUserId: TIERS, bringId: 'a', expiresAtMs: NOW.getTime() + 60_000, state: '{}' });

    expect(await index.senders(AUTRE)).toEqual([TIERS]);
  });

  it('un Bring qui s’est tu de lui-même ne reste pas : le balayage retire ce qui est échu', async () => {
    let now = NOW.getTime();
    const index = memoryBringRecipients(() => now);
    await index.pin({ toUserId: AUTRE, fromUserId: MOI, bringId: 'a', expiresAtMs: now + 60_000, state: '{}' });

    expect(await index.sweep()).toBe(0);
    now += 61_000;
    expect(await index.sweep()).toBe(1);
    expect(await index.senders(AUTRE)).toEqual([]);
  });
});
