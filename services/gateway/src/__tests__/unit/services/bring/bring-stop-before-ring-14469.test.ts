/**
 * #14469 — un arrêt n'est annoncé que pour un Bring qui a SONNÉ.
 *
 * Bloquer l'autre pendant que son Bring est encore en phase d'envoi (index de paire
 * posé, sonnerie pas encore partie) ne doit rien apprendre à personne : ni socket, ni
 * push d'arrêt. Sinon, quand c'est l'expéditeur qui bloque, le BLOQUÉ reçoit un
 * « Bring arrêté » pour un Bring qu'il n'a jamais entendu — il apprend qu'on venait
 * de le sonner. La sonnerie et l'arrêt se disputent UNE marque de phase, prise d'un
 * seul `SETNX` : qui la pose le premier décide.
 *
 * @jest-environment node
 */
import { describe, it, expect } from '@jest/globals';
import { sendBring, stopBring, stopBringsOnBlock, type BringDeps } from '../../../../services/bring/bringService';
import { memoryBringRecipients } from '../../../../services/bring/bringRecipients';
import { AUTRE, MOI, NOW, lien } from '../../../helpers/relation-app';

const user = (id: string) => ({
  id, isActive: true, deletedAt: null, deactivatedAt: null, timezone: null, birthDate: null, displayName: 'X', username: 'x', avatar: null,
  systemLanguage: 'fr', regionalLanguage: null, customDestinationLanguage: null, deviceLocale: null,
});

const memCache = () => {
  const m = new Map<string, string>();
  return {
    store: m,
    get: async (k: string) => m.get(k) ?? null,
    set: async (k: string, v: string) => { m.set(k, v); },
    setnx: async (k: string, v: string) => { if (m.has(k)) return false; m.set(k, v); return true; },
    del: async (k: string) => { m.delete(k); },
  };
};

type Gate = { readonly wait: Promise<void>; readonly open: () => void };
const gate = (): Gate => {
  let open!: () => void;
  const wait = new Promise<void>((r) => { open = r; });
  return { wait, open };
};

function harness(params: { readonly consume?: () => Promise<{ remaining: number; exceeded: boolean }> } = {}) {
  const emits: string[] = [];
  const pushes: string[] = [];
  const released: string[] = [];
  const blocked = { user: false, bring: false };
  const cache = memCache();
  const deps: BringDeps = {
    prisma: {
      user: { findUnique: async (a: { where: { id: string } }) => user(a.where.id), findFirst: async () => (blocked.user ? { id: MOI } : null) },
      userRelation: { findUnique: async () => lien('CLOSE', 'CLOSE') },
      friendRequest: { findFirst: async () => null, findMany: async () => [] },
      relationFeatureSetting: { findUnique: async () => ({ bringBlockedAt: blocked.bring ? new Date(NOW) : null }) },
      userPreferences: { findUnique: async () => null },
    } as never,
    cache,
    recipients: memoryBringRecipients(() => NOW.getTime()),
    quota: {
      consume: params.consume ?? (async () => ({ remaining: 2, exceeded: false })),
      release: async (_perDay, key) => { released.push(key); },
    },
    thresholds: { bring: { perDay: { FRIEND: 1, CLOSE: 3, BLOOD: 30, ATOM: null } } } as never,
    io: { to: (room: string) => ({ emit: (ev: string) => { emits.push(`${room}:${ev}`); } }) } as never,
    push: { sendToUser: async (p: { userId: string; data?: Record<string, unknown> }) => { pushes.push(`${p.userId}:${String(p.data?.type ?? '')}`); return []; } } as never,
    now: () => new Date(NOW),
    criticalAlerts: false,
    enabled: true,
    report: () => undefined,
  };
  return { deps, emits, pushes, released, cache, blocked };
}

const tick = () => new Promise((r) => setImmediate(r));

describe('#14469 — un arrêt n’est annoncé que pour un Bring qui a sonné', () => {
  it('l’expéditeur bloque pendant l’envoi : le bloqué ne reçoit RIEN — ni sonnerie, ni arrêt, ni push', async () => {
    const counting = gate();
    const { deps, emits, pushes, released, blocked } = harness({ consume: async () => { await counting.wait; return { remaining: 2, exceeded: false }; } });

    const sending = sendBring(deps, MOI, AUTRE);
    await tick();
    blocked.user = true;
    await stopBringsOnBlock(deps, { blockerId: MOI, blockedId: AUTRE, scope: 'user' });
    counting.open();
    const out = await sending;

    expect(out.ok).toBe(false);
    expect(emits).toEqual([]);
    expect(pushes).toEqual([]);
    expect(released).toHaveLength(1);
  });

  it('le destinataire bloque le Bring pendant l’envoi : aucune annonce d’arrêt, la sonnerie ne part pas', async () => {
    const counting = gate();
    const { deps, emits, pushes, blocked } = harness({ consume: async () => { await counting.wait; return { remaining: 2, exceeded: false }; } });

    const sending = sendBring(deps, MOI, AUTRE);
    await tick();
    blocked.bring = true;
    await stopBringsOnBlock(deps, { blockerId: AUTRE, blockedId: MOI, scope: 'bring' });
    counting.open();
    await sending;

    expect(emits).toEqual([]);
    expect(pushes).toEqual([]);
  });

  it('un Bring qui a sonné s’arrête toujours en le disant au destinataire et à celui qui bloque', async () => {
    const { deps, emits, blocked } = harness();
    const out = await sendBring(deps, MOI, AUTRE);
    expect(out.ok).toBe(true);

    blocked.bring = true;
    await stopBringsOnBlock(deps, { blockerId: AUTRE, blockedId: MOI, scope: 'bring' });

    expect(emits).toEqual([`user:${AUTRE}:bring:ring`, `user:${AUTRE}:bring:stopped`]);
  });

  it('un arrêt ordinaire d’un Bring qui a sonné prévient encore les deux', async () => {
    const { deps, emits } = harness();
    const out = await sendBring(deps, MOI, AUTRE);
    if (!out.ok) throw new Error('attendu envoyé');

    await stopBring(deps, AUTRE, out.data.bringId);

    expect(emits).toEqual([`user:${AUTRE}:bring:ring`, `user:${AUTRE}:bring:stopped`, `user:${MOI}:bring:stopped`]);
  });

  it('l’arrêt arrive entre l’écriture de l’état et la sonnerie : il gagne la marque, la sonnerie ne part pas et rien n’est annoncé', async () => {
    const { deps, emits, pushes, released, cache } = harness();
    const realGet = cache.get;
    let armed = true;
    const racing = {
      ...cache,
      get: async (k: string) => {
        if (armed && k.startsWith('bring:pair:')) {
          const raw = await realGet(k);
          if (raw && (await realGet(`bring:${(JSON.parse(raw) as { bringId: string }).bringId}`))) {
            armed = false;
            await stopBringsOnBlock({ ...deps, cache }, { blockerId: MOI, blockedId: AUTRE, scope: 'user' });
          }
          return realGet(k);
        }
        return realGet(k);
      },
    };

    const out = await sendBring({ ...deps, cache: racing }, MOI, AUTRE);

    expect(out.ok).toBe(false);
    expect(emits).toEqual([]);
    expect(pushes).toEqual([]);
    expect(released).toHaveLength(1);
    expect([...cache.store.keys()].filter((k) => !k.startsWith('bring:phase:'))).toEqual([]);
  });
});
