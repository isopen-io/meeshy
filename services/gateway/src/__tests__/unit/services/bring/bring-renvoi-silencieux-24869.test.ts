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
  return { ...w, deps, base: w.deps };
}

const withoutId = (outcome: Awaited<ReturnType<typeof sendBring>>, bringId: string) =>
  outcome.ok ? { ...outcome, data: { ...outcome.data, bringId: outcome.data.bringId === bringId ? 'LE-MÊME' : outcome.data.bringId } } : outcome;

/** Une marque PRISE (`{ taken: … }`, #24876) est inerte : elle ne sert plus rien, à personne, et expire. */
const liveSilence = (store: Map<string, string>) => [...store.entries()]
  .filter(([k, v]) => k.startsWith('bring:silence:') && !('taken' in (JSON.parse(v) as object)))
  .map(([k]) => k);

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

  it('annuler puis renvoyer dans la fenêtre rend 201 et un NOUVEAU Bring, comme à l’ordinaire — qui ne sonne nulle part', async () => {
    const ordinary = await ringing();
    await stopBring(ordinary.deps, MOI, ordinary.bringId);
    const silenced = await silencedByBlock();
    await stopBring(silenced.deps, MOI, silenced.bringId);
    silenced.emits.length = 0;

    const again = await sendBring(ordinary.deps, MOI, AUTRE);
    const silentAgain = await sendBring(silenced.deps, MOI, AUTRE);

    expect(silentAgain).toMatchObject({ ok: true, status: 201 });
    expect(silentAgain.ok && silentAgain.data.bringId).not.toBe(silenced.bringId);
    expect(withoutId(silentAgain, '')).toEqual({ ...withoutId(again, ''), data: { ...(again.ok ? again.data : {}), bringId: silentAgain.ok ? silentAgain.data.bringId : '' } });
    expect(silenced.emits).toEqual([]);
    expect(silenced.pushes).toEqual([]);
  });

  it('ce Bring fantôme s’annule comme un vrai : 200 et le même arrêt sur les appareils de l’expéditeur, puis 404', async () => {
    const w = await silencedByBlock();
    await stopBring(w.deps, MOI, w.bringId);
    const phantom = await sendBring(w.deps, MOI, AUTRE);
    const phantomId = phantom.ok ? phantom.data.bringId : '';
    w.emits.length = 0;

    expect((await stopBring(w.deps, MOI, phantomId)).status).toBe(200);
    expect(w.emits).toEqual([`user:${MOI}:bring:stopped`]);
    expect((await stopBring(w.deps, MOI, phantomId)).status).toBe(404);
  });

  it('deux renvois CONCURRENTS après l’annulation ne font qu’un Bring : 201 puis 200 le même, comme à l’ordinaire', async () => {
    const ordinary = await ringing();
    await stopBring(ordinary.deps, MOI, ordinary.bringId);
    const silenced = await silencedByBlock();
    await stopBring(silenced.deps, MOI, silenced.bringId);

    const shape = (pair: ReadonlyArray<Awaited<ReturnType<typeof sendBring>>>) =>
      [pair.map((o) => o.status).sort(), new Set(pair.map((o) => (o.ok ? o.data.bringId : ''))).size];
    const ord = await Promise.all([sendBring(ordinary.deps, MOI, AUTRE), sendBring(ordinary.deps, MOI, AUTRE)]);
    const sil = await Promise.all([sendBring(silenced.deps, MOI, AUTRE), sendBring(silenced.deps, MOI, AUTRE)]);

    expect(shape(sil)).toEqual(shape(ord));
    expect(shape(sil)).toEqual([[200, 201], 1]);
  });

  it('un blocage par l’expéditeur qui efface la marque l’emporte sur un renvoi déjà parti : 403, jamais un fantôme', async () => {
    const w = await silencedByBlock();
    await stopBring(w.deps, MOI, w.bringId);
    const racing = {
      ...w.deps,
      quota: { ...w.deps.quota, consume: async (perDay: number, key: string, cost: number) => w.deps.quota.consume(perDay, key, cost) },
      cache: { ...w.deps.cache, advanceStrict: async (k: string, from: string, to: string) => {
        if (k.startsWith('bring:silence:pair:')) await stopBringsOnBlock(w.deps, { blockerId: MOI, blockedId: AUTRE, scope: 'user' });
        return w.cache.advanceStrict(k, from, to);
      } },
    };

    expect(await sendBring(racing, MOI, AUTRE)).toMatchObject({ ok: false, status: 403 });
    expect(liveSilence(w.cache.store)).toEqual([]);
  });

  it('un blocage dont une lecture tombe retire quand même les marques de celui qui bloque', async () => {
    const w = await silencedByBlock();
    const broken = { ...w.deps, recipients: { ...w.deps.recipients, pinned: async () => { throw new Error('redis'); } } };

    await expect(stopBringsOnBlock(broken, { blockerId: MOI, blockedId: AUTRE, scope: 'user' })).rejects.toThrow('redis');
    expect(w.cache.store.has(`bring:silence:pair:${MOI}:${AUTRE}`)).toBe(false);
  });

  it('le fantôme consomme le quota comme un vrai envoi, et le refuse au même seuil', async () => {
    const w = await silencedByBlock();
    await stopBring(w.deps, MOI, w.bringId);
    const released: string[] = [];
    const deps = { ...w.deps, quota: { consume: async () => ({ remaining: 0, exceeded: true }), release: async (_p: number, key: string) => { released.push(key); } } };

    expect(await sendBring(deps, MOI, AUTRE)).toMatchObject({ ok: false, status: 429 });
    expect(released).toHaveLength(1);
  });

  it('l’expéditeur tenu dans le silence qui BLOQUE à son tour voit l’arrêt ordinaire, puis 403 — plus jamais le même Bring', async () => {
    const ordinary = await ringing();
    const both = { ...ordinary.deps, prisma: { ...ordinary.deps.prisma, user: { ...(ordinary.deps.prisma.user as object), findFirst: async () => ({ id: MOI }) } } as never };
    await stopBringsOnBlock(both, { blockerId: MOI, blockedId: AUTRE, scope: 'user' });
    const silenced = await silencedByBlock();

    await stopBringsOnBlock(silenced.deps, { blockerId: MOI, blockedId: AUTRE, scope: 'user' });

    const toMe = (emits: string[]) => emits.filter((e) => e.startsWith(`user:${MOI}:`));
    expect(toMe(silenced.emits)).toEqual(toMe(ordinary.emits));
    expect(toMe(silenced.emits)).toEqual([`user:${MOI}:bring:stopped`]);
    expect(await sendBring(silenced.deps, MOI, AUTRE)).toMatchObject({ ok: false, status: 403 });
    expect(liveSilence(silenced.cache.store)).toEqual([]);
  });

  it('un destinataire qui DÉBLOQUE dans la fenêtre reçoit le Bring suivant : une alarme ne s’avale pas en silence', async () => {
    const w = await silencedByBlock();

    const sent = await sendBring(w.base, MOI, AUTRE);

    expect(sent).toMatchObject({ ok: true, status: 201 });
    expect(w.emits).toEqual([`user:${AUTRE}:bring:ring`]);
  });

  it('l’annulation relit la marque sur Redis : une lecture locale aveugle ne la laisse pas servir un Bring annulé', async () => {
    const w = await silencedByBlock();
    const blind = { ...w.deps, cache: { ...w.deps.cache, get: async (k: string) => (k.startsWith('bring:silence:pair:') ? null : w.cache.get(k)) } };
    await stopBring(blind, MOI, w.bringId);

    expect(JSON.parse(w.cache.store.get(`bring:silence:pair:${MOI}:${AUTRE}`) ?? '{}')).toMatchObject({ cancelled: true });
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
