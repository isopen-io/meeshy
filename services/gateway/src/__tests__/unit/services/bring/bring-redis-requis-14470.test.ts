/**
 * #14470 — l'arrêt d'un Bring ne dépend jamais du repli mémoire du cache.
 *
 * `CacheStore.set` retombait en silence sur la mémoire d'une instance quand Redis décroche : la paire
 * pouvait vivre dans Redis et l'état dans une seule instance ; un `DELETE` servi ailleurs rendait `404`
 * et la sonnerie ne s'arrêtait pas. Le Bring (envoi et arrêt) ne doit donc jamais décider sur une lecture
 * ou une écriture qui n'a pas passé par le magasin partagé : une panne rend `503 BRING_UNAVAILABLE`,
 * jamais `404`, jamais `200`, et aucune émission `bring:stopped` avant la preuve de l'effacement.
 *
 * @jest-environment node
 */
import { describe, it, expect } from '@jest/globals';
import { sendBring, stopBring } from '../../../../services/bring/bringService';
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

  it('la paire illisible sur le magasin partagé dans le règlement ⇒ 503 BRING_UNAVAILABLE, aucun bring:stopped', async () => {
    const w = await rung();
    const unreadable = { ...w.cache, getStrict: async (k: string) => {
      if (k.startsWith(PAIR_PREFIX)) throw new Error('redis');
      return w.cache.getStrict(k);
    } };

    const out = await stopBring({ ...w.deps, cache: unreadable }, AUTRE, w.bringId);

    expect(out).toMatchObject({ ok: false, status: 503, code: 'BRING_UNAVAILABLE' });
    expect(stopped(w.emits)).toEqual([]);
    expect(w.pushes).toEqual([]);
    // Rejeu en magasin sain : l'état n'a pas été perdu, l'arrêt retrouve le Bring et émet.
    expect(await stopBring(w.deps, AUTRE, w.bringId)).toMatchObject({ ok: true, status: 200, data: { stopped: true } });
    expect(stopped(w.emits)).toHaveLength(2);
  });

  it('l’état non effaçable dans le magasin partagé ⇒ 503 BRING_UNAVAILABLE, aucun bring:stopped', async () => {
    const w = await rung();
    const failing = { ...w.cache, delStrict: async (k: string) => {
      if (STATE_KEY.test(k)) throw new Error('redis');
      w.cache.store.delete(k);
    } };

    const out = await stopBring({ ...w.deps, cache: failing }, AUTRE, w.bringId);

    expect(out).toMatchObject({ ok: false, status: 503, code: 'BRING_UNAVAILABLE' });
    expect(stopped(w.emits)).toEqual([]);
    expect(w.pushes).toEqual([]);
    // Rejeu en magasin sain : la paire déjà partie ne fait pas perdre l'état, l'arrêt émet.
    expect(await stopBring(w.deps, AUTRE, w.bringId)).toMatchObject({ ok: true, status: 200, data: { stopped: true } });
    expect(stopped(w.emits)).toHaveLength(2);
  });

  it('la paire non effaçable dans le magasin partagé ⇒ 503 BRING_UNAVAILABLE, aucun bring:stopped', async () => {
    const w = await rung();
    const failing = { ...w.cache, delStrict: async (k: string) => {
      if (k.startsWith(PAIR_PREFIX)) throw new Error('redis');
      w.cache.store.delete(k);
    } };

    const out = await stopBring({ ...w.deps, cache: failing }, AUTRE, w.bringId);

    expect(out).toMatchObject({ ok: false, status: 503, code: 'BRING_UNAVAILABLE' });
    expect(stopped(w.emits)).toEqual([]);
    expect(w.pushes).toEqual([]);
    // Rejeu en magasin sain : l'état est encore là (la paire part en premier), l'arrêt émet au lieu de 404.
    expect(await stopBring(w.deps, AUTRE, w.bringId)).toMatchObject({ ok: true, status: 200, data: { stopped: true } });
    expect(stopped(w.emits)).toHaveLength(2);
    expect([...w.cache.store.keys()].some((k) => k.startsWith(PAIR_PREFIX) || STATE_KEY.test(k))).toBe(false);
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
