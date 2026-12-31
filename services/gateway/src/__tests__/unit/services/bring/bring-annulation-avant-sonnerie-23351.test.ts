/**
 * #23351 — une annulation du Bring avant sa sonnerie l'empêche de sonner, et ne s'annonce pas.
 *
 * Juste avant que le premier envoi ne marque « a sonné », l'expéditeur (ou le destinataire)
 * l'annule aussitôt. La phase « en attente » (#23346) arbitre : l'arrêt y pose « arrêté », donc
 * l'envoi ne passe jamais à « a sonné ». Et puisque l'arrêt y a LU « en attente », rien n'a
 * sonné : aucun « Bring arrêté » ne part, ni en socket ni en push, vers personne.
 *
 * L'identifiant est lu sur la clé `bring:rang:` interceptée, à cet instant précis : un second
 * appui ne le rendrait plus pendant « en attente » (#14468 — il attend la sonnerie, ou rend 503).
 *
 * @jest-environment node
 */
import { describe, it, expect } from '@jest/globals';
import { sendBring, stopBring } from '../../../../services/bring/bringService';
import { AUTRE, MOI } from '../../../helpers/relation-app';
import { world } from '../../../helpers/bring-world';

type Interleaved = { readonly cancel: unknown };

/** Juste avant que le premier envoi ne marque « a sonné » : l'annulation de ce Bring, identifié par sa clé. */
async function cancelBeforeRinging(actor: (bringId: string) => string) {
  const w = world();
  const seen: Interleaved[] = [];
  const hooked = { ...w.cache, setStrict: async (k: string, v: string) => {
    if (k.startsWith('bring:rang:') && seen.length === 0) {
      const bringId = k.slice('bring:rang:'.length);
      seen.push({ cancel: await stopBring(w.deps, actor(bringId), bringId) });
    }
    await w.cache.setStrict(k, v);
  } };
  const first = await sendBring({ ...w.deps, cache: hooked }, MOI, AUTRE);
  return { ...w, first, seen: seen[0] };
}

describe('#23351 — annulation avant la sonnerie', () => {
  it('l’annulation réussit (200)', async () => {
    const { seen } = await cancelBeforeRinging(() => MOI);

    expect(seen.cancel).toMatchObject({ ok: true, status: 200, data: { stopped: true } });
  });

  it('rien ne sonne : le premier envoi n’émet ni bring:ring ni push de sonnerie', async () => {
    const { first, emits, pushes } = await cancelBeforeRinging(() => MOI);

    expect(first).toMatchObject({ ok: false, status: 404 });
    expect(emits.filter((e) => e.endsWith(':bring:ring'))).toEqual([]);
    expect(pushes).toEqual([]);
  });

  it('rien n’ayant sonné, aucun « Bring arrêté » ne part, ni en socket ni en push, vers personne', async () => {
    const { emits, pushes } = await cancelBeforeRinging(() => MOI);

    expect(emits).toEqual([]);
    expect(pushes).toEqual([]);
  });

  it('un arrêt par le destinataire qui tient déjà l’identifiant, avant la sonnerie, reste muet lui aussi', async () => {
    const { first, emits, pushes } = await cancelBeforeRinging(() => AUTRE);

    expect(first).toMatchObject({ ok: false, status: 404 });
    expect(emits).toEqual([]);
    expect(pushes).toEqual([]);
  });

  it('le décompte du jour est rendu et rien ne reste en cache', async () => {
    const { released, cache } = await cancelBeforeRinging(() => MOI);

    expect(released).toHaveLength(1);
    expect([...cache.store.keys()].filter((k) => !k.startsWith('bring:phase:'))).toEqual([]);
  });
});

describe('#23953 — l’envoi annulé avant sa sonnerie se dit « annulé », pas « introuvable »', () => {
  it('le premier envoi rend 404 BRING_CANCELLED : le client qui le connaît se tait, un ancien lit le 404 d’avant', async () => {
    const { first } = await cancelBeforeRinging(() => MOI);

    expect(first).toMatchObject({ ok: false, status: 404, code: 'BRING_CANCELLED' });
  });

  it('un arrêt par le destinataire avant la sonnerie se lit de même : rien n’a sonné, rien ne s’annonce', async () => {
    const { first } = await cancelBeforeRinging(() => AUTRE);

    expect(first).toMatchObject({ ok: false, status: 404, code: 'BRING_CANCELLED' });
  });

  it('une phase évincée avant la sonnerie reste « introuvable » : rien ne dit qu’un arrêt a eu lieu', async () => {
    const w = world();
    const hooked = { ...w.cache, setStrict: async (k: string, v: string) => {
      if (k.startsWith('bring:rang:')) [...w.cache.store.keys()].filter((key) => key.startsWith('bring:phase:')).forEach((key) => w.cache.store.delete(key));
      await w.cache.setStrict(k, v);
    } };

    const first = await sendBring({ ...w.deps, cache: hooked }, MOI, AUTRE);

    expect(first).toMatchObject({ ok: false, status: 404, code: 'BRING_NOT_FOUND' });
    expect(w.emits).toEqual([]);
  });
});

describe('#23351 — ce qui a sonné s’annonce toujours', () => {
  it('une annulation APRÈS la sonnerie arrête chez les deux, socket et push', async () => {
    const { deps, emits, pushes } = world();
    const sent = await sendBring(deps, MOI, AUTRE);
    const bringId = sent.ok ? sent.data.bringId : '';
    emits.length = 0;
    pushes.length = 0;

    expect(await stopBring(deps, MOI, bringId)).toMatchObject({ ok: true, status: 200 });
    expect(emits).toEqual([`user:${AUTRE}:bring:stopped`, `user:${MOI}:bring:stopped`]);
    expect(pushes).not.toEqual([]);
  });

  it('une phase évincée se lit « a pu sonner » : l’arrêt s’annonce', async () => {
    const { deps, emits, cache } = world();
    const sent = await sendBring(deps, MOI, AUTRE);
    const bringId = sent.ok ? sent.data.bringId : '';
    [...cache.store.keys()].filter((k) => k.startsWith('bring:phase:')).forEach((k) => cache.store.delete(k));
    emits.length = 0;

    await stopBring(deps, MOI, bringId);

    expect(emits).toEqual([`user:${AUTRE}:bring:stopped`, `user:${MOI}:bring:stopped`]);
  });
});
