/**
 * #14470 — l'arrêt d'un Bring ne dépend jamais du repli mémoire du cache.
 *
 * `CacheStore.set` retombait en silence sur la mémoire d'une instance quand Redis décroche : la paire
 * pouvait vivre dans Redis et l'état dans une seule instance ; un `DELETE` servi ailleurs rendait `404`
 * et la sonnerie ne s'arrêtait pas. Le Bring (envoi et arrêt) ne doit donc jamais décider sur une lecture
 * ou une écriture qui n'a pas passé par le magasin partagé : une panne rend `503 BRING_UNAVAILABLE`,
 * jamais `404`, jamais `200`. Mais un effacement en panne ne retient jamais l'annonce d'un arrêt : l'état lu et la
 * phase posée suffisent, sinon un téléphone sonnerait jusqu'à l'échéance.
 *
 * @jest-environment node
 */
import { describe, it, expect } from '@jest/globals';
import { sendBring, stopBring, stopBringsOnBlock, stopBringsOnReceptionCut } from '../../../../services/bring/bringService';
import { AUTRE, MOI } from '../../../helpers/relation-app';
import { world } from '../../../helpers/bring-world';

const STATE_KEY = /^bring:[0-9a-f]{24}$/;
const ENDED_KEY = /^bring:ended:[0-9a-f]{24}$/;
const PAIR_PREFIX = 'bring:pair:';

const rings = (emits: readonly string[]) => emits.filter((e) => e.endsWith(':bring:ring'));
const stopped = (emits: readonly string[]) => emits.filter((e) => e.endsWith(':bring:stopped'));

async function rung() {
  const w = world();
  const sent = await sendBring(w.deps, MOI, AUTRE);
  expect(sent).toMatchObject({ ok: true, status: 201 });
  const bringId = sent.ok ? sent.data.bringId : '';
  w.emits.length = 0;
  w.pushes.length = 0;
  return { ...w, bringId };
}

describe('#14470 — envoi : l’état doit vivre dans le magasin partagé', () => {
  it('l’état non écrit dans le magasin partagé ⇒ 503 BRING_UNAVAILABLE, aucun ring, décompte rendu, rien de persistant', async () => {
    const w = world();
    const failing = { ...w.cache, setStrict: async (k: string, v: string) => {
      if (STATE_KEY.test(k)) throw new Error('redis');
      await w.cache.setStrict(k, v);
    } };

    const out = await sendBring({ ...w.deps, cache: failing }, MOI, AUTRE);

    expect(out).toMatchObject({ ok: false, status: 503, code: 'BRING_UNAVAILABLE' });
    expect(rings(w.emits)).toEqual([]);
    expect(w.pushes).toEqual([]);
    expect(w.released).toHaveLength(1);
    expect([...w.cache.store.keys()]).toEqual([]);
  });

  it('l’état non écrit puis la paire illisible ⇒ 503, et le décompte est rendu quand même', async () => {
    const w = world();
    const failing = { ...w.cache,
      setStrict: async (k: string, v: string) => { if (STATE_KEY.test(k)) throw new Error('redis'); await w.cache.setStrict(k, v); },
      getStrict: async (k: string) => { if (k.startsWith(PAIR_PREFIX)) throw new Error('redis'); return w.cache.getStrict(k); },
    };

    expect(await sendBring({ ...w.deps, cache: failing }, MOI, AUTRE)).toMatchObject({ ok: false, status: 503 });
    expect(w.released).toHaveLength(1);
  });

  it('paire déjà tenue mais lecture partagée en panne ⇒ 503 BRING_UNAVAILABLE, pas le même Bring en 200', async () => {
    const w = world();
    expect(await sendBring(w.deps, MOI, AUTRE)).toMatchObject({ ok: true, status: 201 });
    const unreadable = { ...w.cache, getStrict: async (k: string) => {
      if (k.startsWith(PAIR_PREFIX)) throw new Error('redis');
      return w.cache.getStrict(k);
    } };

    const out = await sendBring({ ...w.deps, cache: unreadable }, MOI, AUTRE);

    expect(out).toMatchObject({ ok: false, status: 503, code: 'BRING_UNAVAILABLE' });
    expect(rings(w.emits)).toHaveLength(1);
  });

  it('cas sain inchangé : 201 à l’envoi, puis 200 à l’arrêt du destinataire', async () => {
    const { deps, bringId } = await rung();

    expect(await stopBring(deps, AUTRE, bringId)).toMatchObject({ ok: true, status: 200, data: { stopped: true } });
  });
});

describe('#14470 — arrêt : une lecture ou un effacement impossible rend 503, jamais 404', () => {
  it('l’état illisible sur le magasin partagé à l’arrêt ⇒ 503 BRING_UNAVAILABLE, aucun bring:stopped', async () => {
    const w = await rung();
    const unreadable = { ...w.cache, getStrict: async (k: string) => {
      if (STATE_KEY.test(k)) throw new Error('redis');
      return w.cache.getStrict(k);
    } };

    const out = await stopBring({ ...w.deps, cache: unreadable }, AUTRE, w.bringId);

    expect(out).toMatchObject({ ok: false, status: 503, code: 'BRING_UNAVAILABLE' });
    expect(stopped(w.emits)).toEqual([]);
    expect(w.pushes).toEqual([]);
  });

  const redis = () => { throw new Error('redis'); };
  type Cache = Awaited<ReturnType<typeof rung>>['cache'];
  const isPair = (k: string) => k.startsWith(PAIR_PREFIX);
  const isState = (k: string) => STATE_KEY.test(k);
  const failures: ReadonlyArray<readonly [string, (cache: Cache) => Partial<Cache>]> = [
    ['la paire illisible', (cache) => ({ getStrict: async (k) => (isPair(k) ? redis() : cache.getStrict(k)) })],
    ['la paire non effaçable', (cache) => ({ delStrict: async (k) => (isPair(k) ? redis() : cache.delStrict(k)) })],
    ['l’état non effaçable', (cache) => ({ delStrict: async (k) => (isState(k) ? redis() : cache.delStrict(k)) })],
    ['l’état effacé, réponse perdue', (cache) => ({ delStrict: async (k) => { await cache.delStrict(k); if (isState(k)) redis(); } })],
  ];

  it.each(failures)('%s ⇒ 503, l’arrêt est annoncé une fois, et le rejeu rend 200 sans le redire', async (_cas, fail) => {
    const w = await rung();

    const out = await stopBring({ ...w.deps, cache: { ...w.cache, ...fail(w.cache) } }, AUTRE, w.bringId, 'coming');

    expect(out).toMatchObject({ ok: false, status: 503, code: 'BRING_UNAVAILABLE' });
    expect(stopped(w.emits)).toEqual([`user:${AUTRE}:bring:stopped`, `user:${MOI}:bring:stopped`]);
    const pushed = w.pushes.length;
    expect(pushed).toBeGreaterThan(0);

    expect(await stopBring(w.deps, AUTRE, w.bringId)).toMatchObject({ ok: true, status: 200, data: { stopped: true, reply: 'coming' } });
    expect(stopped(w.emits)).toHaveLength(2);
    expect(w.pushes).toHaveLength(pushed);
    expect([...w.cache.store.keys()].some((k) => isPair(k) || isState(k))).toBe(false);
  });

  it.each(failures)('%s, l’expéditeur annule ⇒ 503, et les deux apprennent l’arrêt', async (_cas, fail) => {
    const w = await rung();

    expect(await stopBring({ ...w.deps, cache: { ...w.cache, ...fail(w.cache) } }, MOI, w.bringId)).toMatchObject({ ok: false, status: 503 });
    expect(stopped(w.emits)).toEqual([`user:${AUTRE}:bring:stopped`, `user:${MOI}:bring:stopped`]);
    await stopBring(w.deps, MOI, w.bringId);
    expect(stopped(w.emits)).toHaveLength(2);
  });

  it.each(failures)('%s, le destinataire bloque ⇒ sa sonnerie s’arrête, l’échec remonte, le bloqué n’apprend rien', async (_cas, fail) => {
    const w = await rung();

    await expect(stopBringsOnBlock({ ...w.deps, cache: { ...w.cache, ...fail(w.cache) } }, { blockerId: AUTRE, blockedId: MOI, scope: 'user' })).rejects.toThrow('redis');
    expect(stopped(w.emits)).toEqual([`user:${AUTRE}:bring:stopped`]);
    expect(w.pushes.length).toBeGreaterThan(0);
  });

  it.each(failures)('%s, le destinataire coupe « Recevoir des Bring » ⇒ sa sonnerie s’arrête, l’échec remonte', async (_cas, fail) => {
    const w = await rung();
    const prisma = { ...w.deps.prisma, userPreferences: { findUnique: async () => ({ notification: { bringEnabled: false } }) } } as never;

    await expect(stopBringsOnReceptionCut({ ...w.deps, prisma, cache: { ...w.cache, ...fail(w.cache) } }, AUTRE)).rejects.toThrow('redis');
    expect(stopped(w.emits)).toEqual([`user:${AUTRE}:bring:stopped`]);
  });

  const phaseWrittenAnswerLost = (cache: Cache): Partial<Cache> => {
    let lost = false;
    return { swapUnlessStrict: async (k, v, keep) => {
      const previous = await cache.swapUnlessStrict(k, v, keep);
      if (!lost) { lost = true; redis(); }
      return previous;
    } };
  };

  it('la phase écrite, réponse perdue : l’arrêt du destinataire est annoncé quand même', async () => {
    const w = await rung();

    expect(await stopBring({ ...w.deps, cache: { ...w.cache, ...phaseWrittenAnswerLost(w.cache) } }, AUTRE, w.bringId)).toMatchObject({ ok: true, status: 200 });
    expect(stopped(w.emits)).toEqual([`user:${AUTRE}:bring:stopped`, `user:${MOI}:bring:stopped`]);
  });

  it('la phase écrite, réponse perdue : un blocage fait taire le téléphone, sans rien dire au bloqué', async () => {
    const w = await rung();

    await stopBringsOnBlock({ ...w.deps, cache: { ...w.cache, ...phaseWrittenAnswerLost(w.cache) } }, { blockerId: AUTRE, blockedId: MOI, scope: 'user' });
    expect(stopped(w.emits)).toEqual([`user:${AUTRE}:bring:stopped`]);
  });

  it('tout le magasin partagé tombe après la lecture de l’état ⇒ 503, et l’arrêt est annoncé', async () => {
    const w = await rung();
    const down = { ...w.cache,
      getStrict: async (k: string) => (isState(k) ? w.cache.getStrict(k) : redis()),
      setStrict: async () => redis(), delStrict: async () => redis(), swapUnlessStrict: async () => redis(),
    };

    expect(await stopBring({ ...w.deps, cache: down }, AUTRE, w.bringId)).toMatchObject({ ok: false, status: 503 });
    expect(stopped(w.emits)).toHaveLength(2);
  });
});

describe('#14470 — la trace d’un arrêt rejoué passe aussi par le magasin partagé', () => {
  it('la trace illisible sur le magasin partagé au rejeu ⇒ 503 BRING_UNAVAILABLE, pas 404', async () => {
    const w = await rung();
    expect(await stopBring(w.deps, AUTRE, w.bringId)).toMatchObject({ ok: true, status: 200 });
    w.emits.length = 0;
    w.pushes.length = 0;
    const unreadable = { ...w.cache, getStrict: async (k: string) => {
      if (ENDED_KEY.test(k)) throw new Error('redis');
      return w.cache.getStrict(k);
    } };

    const out = await stopBring({ ...w.deps, cache: unreadable }, AUTRE, w.bringId);

    expect(out).toMatchObject({ ok: false, status: 503, code: 'BRING_UNAVAILABLE' });
    expect(stopped(w.emits)).toEqual([]);
  });

  it('la trace non écrite dans le magasin partagé : l’arrêt rend 200, mais ne se rejoue pas en 200', async () => {
    const w = await rung();
    const failing = { ...w.cache, setStrict: async (k: string, v: string) => {
      if (ENDED_KEY.test(k)) throw new Error('redis');
      await w.cache.setStrict(k, v);
    } };
    const deps = { ...w.deps, cache: failing };

    expect(await stopBring(deps, AUTRE, w.bringId)).toMatchObject({ ok: true, status: 200 });
    expect(await stopBring(deps, AUTRE, w.bringId)).toMatchObject({ ok: false, status: 404, code: 'BRING_NOT_FOUND' });
  });
});
