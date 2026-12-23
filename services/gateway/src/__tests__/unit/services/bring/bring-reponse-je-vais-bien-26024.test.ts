/**
 * #26024 — le destinataire d'un Bring répond « Je vais bien » : la sonnerie s'arrête comme avant, et
 * celui qui sonne reçoit la réponse, une seule fois. L'expéditeur ne peut pas répondre à sa propre
 * sonnerie, et ni un blocage ni un silence ne se lisent dans la présence ou l'absence de la réponse.
 *
 * @jest-environment node
 */
import { describe, it, expect } from '@jest/globals';
import type { BringStopReply, BringStoppedEventData } from '@meeshy/shared/types/bring';
import { sendBring, stopBring, stopBringsOnBlock, type BringDeps } from '../../../../services/bring/bringService';
import { AUTRE, MOI } from '../../../helpers/relation-app';
import { world } from '../../../helpers/bring-world';

type Stop = { readonly room: string; readonly payload: BringStoppedEventData };
type Fine = { readonly fromUserId: string; readonly toUserId: string; readonly reply: BringStopReply };
type StopPush = { readonly userId: string; readonly payload: { readonly data: Record<string, unknown> } };

async function rung() {
  const w = world();
  const stops: Stop[] = [];
  const fines: Fine[] = [];
  const pushes: StopPush[] = [];
  const deps: BringDeps = {
    ...w.deps,
    io: {
      to: (room: string) => ({
        emit: (event: string, payload: BringStoppedEventData) => { if (event === 'bring:stopped') stops.push({ room, payload }); },
      }),
    } as never,
    push: { sendToUser: async (push: StopPush) => { if (push.payload.data.type === 'bring_stopped') pushes.push(push); return []; } } as never,
    onPhrase: (spoken) => { if (spoken.direction === 'reply') fines.push({ fromUserId: spoken.fromUserId, toUserId: spoken.toUserId, reply: spoken.phrase }); },
  };
  const sent = await sendBring(deps, MOI, AUTRE);
  if (sent.ok === false) throw new Error(sent.code);
  return { ...w, deps, stops, fines, pushes, bringId: sent.data.bringId };
}

const roomsOf = (stops: readonly Stop[]) => stops.map((s) => s.room).sort();
const BOTH = [`user:${AUTRE}`, `user:${MOI}`].sort();

describe('#26024 — « Je vais bien » arrête la sonnerie et le dit', () => {
  it('le destinataire répond : les deux l’apprennent, raison inchangée, et ses appareils cessent de sonner', async () => {
    const { deps, stops, fines, pushes, bringId } = await rung();

    await expect(stopBring(deps, AUTRE, bringId, 'ok')).resolves.toEqual({ ok: true, status: 200, data: { bringId, stopped: true, reply: 'ok' } });

    expect(roomsOf(stops)).toEqual(BOTH);
    stops.forEach((s) => expect(s.payload).toMatchObject({ bringId, reason: 'recipient', reply: 'ok' }));
    expect(pushes).toHaveLength(2);
    pushes.forEach((p) => {
      expect(p.userId).toBe(AUTRE);
      expect(p.payload.data).toEqual({ type: 'bring_stopped', bringId, reason: 'recipient', reply: 'ok' });
    });
    expect(fines).toEqual([{ fromUserId: MOI, toUserId: AUTRE, reply: 'ok' }]);
  });

  it('un arrêt sans réponse garde exactement la forme d’avant : la clé `reply` est absente', async () => {
    const { deps, stops, fines, pushes, bringId } = await rung();

    await stopBring(deps, AUTRE, bringId);

    expect(roomsOf(stops)).toEqual(BOTH);
    stops.forEach((s) => expect(Object.keys(s.payload).sort()).toEqual(['bringId', 'fromUserId', 'reason', 'stoppedAt', 'toUserId']));
    pushes.forEach((p) => expect(Object.keys(p.payload.data).sort()).toEqual(['bringId', 'reason', 'type']));
    expect(fines).toEqual([]);
  });

  it('l’expéditeur qui « répond » annule, rien de plus', async () => {
    const { deps, stops, fines, pushes, bringId } = await rung();

    await expect(stopBring(deps, MOI, bringId, 'ok')).resolves.toMatchObject({ ok: true, status: 200 });

    expect(stops).toHaveLength(2);
    stops.forEach((s) => { expect(s.payload.reason).toBe('sender'); expect(s.payload).not.toHaveProperty('reply'); });
    pushes.forEach((p) => expect(p.payload.data).not.toHaveProperty('reply'));
    expect(fines).toEqual([]);
  });
});

describe('#26024 — la réponse n’est annoncée qu’une fois', () => {
  it('deux appareils répondent ensemble : une seule annonce', async () => {
    const { deps, stops, fines, bringId } = await rung();

    await Promise.all([stopBring(deps, AUTRE, bringId, 'ok'), stopBring(deps, AUTRE, bringId, 'ok')]);

    expect(roomsOf(stops)).toEqual(BOTH);
    expect(fines).toHaveLength(1);
  });

  it('l’arrêt rejoué rend le même succès au même destinataire, sans rien annoncer ; l’expéditeur, lui, garde 404', async () => {
    const { deps, stops, fines, bringId } = await rung();
    await stopBring(deps, AUTRE, bringId, 'ok');

    await expect(stopBring(deps, AUTRE, bringId, 'yep')).resolves.toEqual({ ok: true, status: 200, data: { bringId, stopped: true, reply: 'ok' } });
    await expect(stopBring(deps, MOI, bringId)).resolves.toMatchObject({ ok: false, status: 404 });

    expect(stops).toHaveLength(2);
    expect(fines).toHaveLength(1);
  });

  it('déjà arrêté par l’expéditeur, ou expiré : 404, aucune réponse', async () => {
    const cancelled = await rung();
    await stopBring(cancelled.deps, MOI, cancelled.bringId);
    const expired = await rung();
    expired.cache.store.clear();

    await expect(stopBring(cancelled.deps, AUTRE, cancelled.bringId, 'ok')).resolves.toMatchObject({ ok: false, status: 404 });
    await expect(stopBring(expired.deps, AUTRE, expired.bringId, 'ok')).resolves.toMatchObject({ ok: false, status: 404 });

    expect([...cancelled.stops, ...expired.stops].some((s) => 'reply' in s.payload)).toBe(false);
    expect([...cancelled.fines, ...expired.fines]).toEqual([]);
  });
});

describe('#26024 — la réponse ne trahit ni un blocage ni un silence', () => {
  it('qui a bloqué l’expéditeur ne lui répond plus : 404 pour lui, rien pour l’expéditeur', async () => {
    const { deps, stops, fines, bringId } = await rung();
    await stopBringsOnBlock(deps, { blockerId: AUTRE, blockedId: MOI, scope: 'user' });

    await expect(stopBring(deps, AUTRE, bringId, 'ok')).resolves.toMatchObject({ ok: false, status: 404 });

    expect(roomsOf(stops)).toEqual([`user:${AUTRE}`]);
    expect(stops.some((s) => 'reply' in s.payload)).toBe(false);
    expect(fines).toEqual([]);
  });

  it('la réponse qui perd la course contre le blocage n’annonce rien à l’expéditeur', async () => {
    const { deps, stops, fines, bringId, cache } = await rung();
    const raw = cache.store.get(`bring:${bringId}`);
    await stopBringsOnBlock(deps, { blockerId: AUTRE, blockedId: MOI, scope: 'user' });
    cache.store.set(`bring:${bringId}`, raw ?? '');

    await stopBring(deps, AUTRE, bringId, 'ok');

    expect(roomsOf(stops)).toEqual([`user:${AUTRE}`]);
    expect(fines).toEqual([]);
  });

  it('l’expéditeur tenu dans le silence annule : même arrêt avec ou sans `reply`, comme à l’ordinaire', async () => {
    const cancelIn = async (blocked: boolean, reply?: BringStopReply) => {
      const w = await rung();
      if (blocked) await stopBringsOnBlock(w.deps, { blockerId: AUTRE, blockedId: MOI, scope: 'user' });
      const outcome = await stopBring(w.deps, MOI, w.bringId, reply);
      const mine = w.stops.filter((s) => s.room === `user:${MOI}`).map(({ payload: { bringId: _id, ...rest } }) => rest);
      return { status: outcome.status, mine, fines: w.fines };
    };

    const ordinary = await cancelIn(false);
    expect(ordinary.mine).toHaveLength(1);
    expect(await cancelIn(false, 'ok')).toEqual(ordinary);
    expect(await cancelIn(true)).toEqual(ordinary);
    expect(await cancelIn(true, 'ok')).toEqual(ordinary);
  });
});
