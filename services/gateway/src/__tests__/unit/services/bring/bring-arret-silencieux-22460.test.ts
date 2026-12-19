/**
 * #22460 — un Bring arrêté EN SILENCE (blocage par le destinataire, coupure de « Recevoir des Bring ») ne se
 * devine pas par l'annulation de l'expéditeur : son `DELETE /bring/:id` rend `200`, comme l'arrêt d'un Bring
 * qui sonne encore, jusqu'à l'échéance — sans rien annoncer à personne. Et une lecture de préférence en panne,
 * qui ferme par prudence, se journalise.
 *
 * @jest-environment node
 */
import { describe, it, expect } from '@jest/globals';
import { sendBring, stopBring, stopBringsOnBlock, stopBringsOnReceptionCut } from '../../../../services/bring/bringService';
import { AUTRE, MOI, NOW, TIERS } from '../../../helpers/relation-app';
import { world } from '../../../helpers/bring-world';

async function ringing() {
  const w = world();
  const sent = await sendBring(w.deps, MOI, AUTRE);
  const bringId = sent.ok ? sent.data.bringId : '';
  w.emits.length = 0;
  w.pushes.length = 0;
  return { ...w, bringId };
}

const cutReception = (w: Awaited<ReturnType<typeof ringing>>) => ({
  ...w.deps,
  prisma: { ...w.deps.prisma, userPreferences: { findUnique: async () => ({ notification: { bringEnabled: false } }) } } as never,
});

describe('#22460 — un Bring arrêté en silence', () => {
  it('bloqué par le destinataire : l’annulation de l’expéditeur rend 200, et ses appareils voient le même arrêt qu’à l’ordinaire', async () => {
    const ordinary = await ringing();
    await stopBring(ordinary.deps, MOI, ordinary.bringId);
    const w = await ringing();
    await stopBringsOnBlock(w.deps, { blockerId: AUTRE, blockedId: MOI, scope: 'user' });
    w.emits.length = 0;
    w.pushes.length = 0;

    const cancelled = await stopBring(w.deps, MOI, w.bringId);

    expect(cancelled).toEqual({ ok: true, status: 200, data: { bringId: w.bringId, stopped: true } });
    const toMe = (emits: string[]) => emits.filter((e) => e.startsWith(`user:${MOI}:`));
    expect(toMe(w.emits)).toEqual(toMe(ordinary.emits));
    expect(toMe(w.emits)).toEqual([`user:${MOI}:bring:stopped`]);
    expect(w.emits.filter((e) => e.startsWith(`user:${AUTRE}:`))).toEqual([]);
    expect(w.pushes).toEqual([]);
  });

  it('annuler DEUX fois rend 200 puis 404, arrêté en silence comme à l’ordinaire', async () => {
    const ordinary = await ringing();
    const silenced = await ringing();
    await stopBringsOnBlock(silenced.deps, { blockerId: AUTRE, blockedId: MOI, scope: 'user' });

    const twice = async (w: Awaited<ReturnType<typeof ringing>>) => [
      (await stopBring(w.deps, MOI, w.bringId)).status,
      (await stopBring(w.deps, MOI, w.bringId)).status,
    ];

    expect(await twice(ordinary)).toEqual([200, 404]);
    expect(await twice(silenced)).toEqual([200, 404]);
  });

  it('un Bring déjà échu au moment du blocage ne pose aucune marque : l’annulation rend le 404 d’un Bring échu', async () => {
    const w = await ringing();
    const late = { ...w.deps, now: () => new Date(NOW.getTime() + 24 * 3600 * 1000) };
    await stopBringsOnBlock(late, { blockerId: AUTRE, blockedId: MOI, scope: 'user' });

    expect([...w.cache.store.keys()].filter((k) => k.startsWith('bring:silence:'))).toEqual([]);
    expect(await stopBring(late, MOI, w.bringId)).toMatchObject({ ok: false, status: 404 });
  });

  it('une marque qui ne s’écrit pas se journalise, et l’annulation retombe sur le 404 d’avant (assumé)', async () => {
    const w = await ringing();
    const reports: string[] = [];
    const deps = {
      ...w.deps,
      report: (message: string) => { reports.push(message); },
      cache: {
        ...w.deps.cache,
        setStrict: async (k: string, v: string) => { if (k.startsWith('bring:silence:')) throw new Error('redis'); return w.cache.setStrict(k, v); },
        setnxStrict: async (k: string, v: string) => { if (k.startsWith('bring:silence:')) throw new Error('redis'); return w.cache.setnxStrict(k, v); },
      },
    };
    await stopBringsOnBlock(deps, { blockerId: AUTRE, blockedId: MOI, scope: 'user' });

    expect(reports).toContain('Bring silence not kept');
    expect(await stopBring(deps, MOI, w.bringId)).toMatchObject({ ok: false, status: 404 });
  });

  it('réception coupée par le destinataire : l’annulation de l’expéditeur rend 200', async () => {
    const w = await ringing();
    const deps = cutReception(w);
    await stopBringsOnReceptionCut(deps, AUTRE);

    expect(await stopBring(deps, MOI, w.bringId)).toMatchObject({ ok: true, status: 200 });
  });

  it('ni le destinataire ni un tiers n’en tirent un 200 : la marque ne sert qu’à l’expéditeur tenu dans le silence', async () => {
    const w = await ringing();
    await stopBringsOnBlock(w.deps, { blockerId: AUTRE, blockedId: MOI, scope: 'user' });

    expect(await stopBring(w.deps, TIERS, w.bringId)).toMatchObject({ ok: false, status: 404 });
    expect(await stopBring(w.deps, AUTRE, w.bringId)).toMatchObject({ ok: false, status: 404 });
  });

  it('un arrêt annoncé à l’expéditeur ne pose aucune marque : son annulation reste un 404', async () => {
    const w = await ringing();
    await stopBring(w.deps, AUTRE, w.bringId);

    expect(await stopBring(w.deps, MOI, w.bringId)).toMatchObject({ ok: false, status: 404 });
  });

  it('une marque illisible ne rend jamais 200 : la lecture en panne retombe sur le 404 d’avant', async () => {
    const w = await ringing();
    await stopBringsOnBlock(w.deps, { blockerId: AUTRE, blockedId: MOI, scope: 'user' });
    const broken = { ...w.deps, cache: { ...w.deps.cache, get: async (k: string) => { if (k.startsWith('bring:silence:')) throw new Error('redis'); return w.cache.get(k); } } };

    expect(await stopBring(broken, MOI, w.bringId)).toMatchObject({ ok: false, status: 404 });
  });

  it('une lecture de « Recevoir des Bring » en panne ferme ET se journalise', async () => {
    const w = world();
    const reports: string[] = [];
    const deps = {
      ...w.deps,
      report: (message: string) => { reports.push(message); },
      prisma: { ...w.deps.prisma, userPreferences: { findUnique: async () => { throw new Error('mongo'); } } } as never,
    };

    const sent = await sendBring(deps, MOI, AUTRE);

    expect(sent.ok).toBe(false);
    expect(reports).toContain('Bring reception preferences unreadable');
  });
});
