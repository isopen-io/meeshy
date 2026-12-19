/**
 * #24869 — un Bring arrêté EN SILENCE (blocage par le destinataire, coupure de « Recevoir des Bring ») ne se
 * devine pas non plus par un SECOND ENVOI : tant que la fenêtre de sonnerie court, l'expéditeur reçoit ce qu'il
 * recevrait d'un Bring qui sonne encore — le même `200`, le même `bringId`, sans resonner — et la disponibilité
 * qu'on lui sert est celle d'un Bring en vol. Au-delà de l'échéance, la loi ordinaire reprend (`403`, comme un
 * niveau insuffisant, #14677).
 *
 * @jest-environment node
 */
import { describe, it, expect } from '@jest/globals';
import { bringAvailability, sendBring, stopBring, stopBringsOnBlock, stopBringsOnReceptionCut } from '../../../../services/bring/bringService';
import { AUTRE, MOI, NOW } from '../../../helpers/relation-app';
import { world } from '../../../helpers/bring-world';

async function ringing() {
  const w = world();
  const sent = await sendBring(w.deps, MOI, AUTRE);
  const bringId = sent.ok ? sent.data.bringId : '';
  w.emits.length = 0;
  w.pushes.length = 0;
  return { ...w, bringId };
}

type Ringing = Awaited<ReturnType<typeof ringing>>;

const blockedBy = (w: Ringing) => ({
  ...w.deps,
  prisma: { ...w.deps.prisma, user: { ...(w.deps.prisma.user as object), findFirst: async () => ({ id: AUTRE }) } } as never,
});

const receptionCut = (w: Ringing) => ({
  ...w.deps,
  prisma: { ...w.deps.prisma, userPreferences: { findUnique: async () => ({ notification: { bringEnabled: false } }) } } as never,
});

async function silencedByBlock() {
  const w = await ringing();
  const deps = blockedBy(w);
  await stopBringsOnBlock(deps, { blockerId: AUTRE, blockedId: MOI, scope: 'user' });
  w.emits.length = 0;
  w.pushes.length = 0;
  return { ...w, deps };
}

const withoutId = (outcome: Awaited<ReturnType<typeof sendBring>>, bringId: string) =>
  outcome.ok ? { ...outcome, data: { ...outcome.data, bringId: outcome.data.bringId === bringId ? 'LE-MÊME' : outcome.data.bringId } } : outcome;

describe('#24869 — un second envoi ne révèle pas le Bring arrêté en silence', () => {
  it('bloqué par le destinataire : le second envoi rend le MÊME Bring en 200, comme à l’ordinaire, sans resonner', async () => {
    const ordinary = await ringing();
    const silenced = await silencedByBlock();

    const again = await sendBring(ordinary.deps, MOI, AUTRE);
    const silentAgain = await sendBring(silenced.deps, MOI, AUTRE);

    expect(silentAgain).toMatchObject({ ok: true, status: 200, data: { bringId: silenced.bringId } });
    expect(withoutId(silentAgain, silenced.bringId)).toEqual(withoutId(again, ordinary.bringId));
    expect(silenced.emits).toEqual([]);
    expect(silenced.pushes).toEqual([]);
  });

  it('réception coupée par le destinataire : le second envoi rend le MÊME Bring en 200', async () => {
    const w = await ringing();
    const deps = receptionCut(w);
    await stopBringsOnReceptionCut(deps, AUTRE);

    expect(await sendBring(deps, MOI, AUTRE)).toMatchObject({ ok: true, status: 200, data: { bringId: w.bringId } });
  });

  it('la disponibilité servie à l’expéditeur est celle d’un Bring en vol, à l’identique', async () => {
    const ordinary = await ringing();
    const silenced = await silencedByBlock();

    const served = await bringAvailability(silenced.deps, MOI, AUTRE);

    expect(served).toEqual(await bringAvailability(ordinary.deps, MOI, AUTRE));
    expect(served.available).toBe(true);
  });

  it('après l’échéance, la loi ordinaire reprend : 403 et disponibilité fermée', async () => {
    const w = await silencedByBlock();
    const later = { ...w.deps, now: () => new Date(NOW.getTime() + 3 * 60 * 1000) };

    expect(await sendBring(later, MOI, AUTRE)).toMatchObject({ ok: false, status: 403 });
    expect((await bringAvailability(later, MOI, AUTRE)).available).toBe(false);
  });

  it('l’annulation de l’expéditeur clôt le silence, comme elle clôt un Bring ordinaire : rien ne reste', async () => {
    const w = await silencedByBlock();
    await stopBring(w.deps, MOI, w.bringId);

    expect([...w.cache.store.keys()].filter((k) => k.startsWith('bring:silence:'))).toEqual([]);
  });

  it('un Bring qui n’avait pas sonné ne laisse aucun « même Bring » à servir : l’expéditeur ne l’a jamais reçu', async () => {
    const w = await ringing();
    w.cache.store.set(`bring:phase:${w.bringId}`, 'attente');
    const deps = blockedBy(w);
    await stopBringsOnBlock(deps, { blockerId: AUTRE, blockedId: MOI, scope: 'user' });

    expect(await sendBring(deps, MOI, AUTRE)).toMatchObject({ ok: false, status: 403 });
  });

  it('le service éteint reste éteint : la marque ne contourne pas l’interrupteur', async () => {
    const w = await silencedByBlock();

    expect(await sendBring({ ...w.deps, enabled: false }, MOI, AUTRE)).toMatchObject({ ok: false, status: 403, code: 'BRING_DISABLED' });
  });

  it('une marque illisible se sert comme son absence : la loi ordinaire (403), jamais une panne', async () => {
    const w = await silencedByBlock();
    const broken = { ...w.deps, cache: { ...w.deps.cache, get: async (k: string) => { if (k.startsWith('bring:silence:')) throw new Error('redis'); return w.cache.get(k); } } };

    expect(await sendBring(broken, MOI, AUTRE)).toMatchObject({ ok: false, status: 403 });
  });
});
