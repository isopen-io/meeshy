/**
 * #25268 — arrêter un Bring qu'on reçoit répond « Je vais bien » à celui qui l'a sonné : le Bring a
 * JOINT la personne, et c'est elle qui l'arrête. Une seule annonce même quand deux arrêts se
 * croisent ; rien quand l'expéditeur annule, ni quand le destinataire bloque (le bloqué n'apprend
 * rien de plus) ; un rappel qui lève ne casse pas l'arrêt.
 *
 * @jest-environment node
 */
import { describe, it, expect } from '@jest/globals';
import { sendBring, stopBring, stopBringsOnBlock } from '../../../../services/bring/bringService';
import { AUTRE, MOI } from '../../../helpers/relation-app';
import { world } from '../../../helpers/bring-world';

async function rung(onRecipientStop?: (pair: { readonly fromUserId: string; readonly toUserId: string }) => void) {
  const w = world();
  const fines: Array<{ readonly fromUserId: string; readonly toUserId: string }> = [];
  const deps = { ...w.deps, onRecipientStop: onRecipientStop ?? ((pair: { readonly fromUserId: string; readonly toUserId: string }) => fines.push(pair)) };
  const sent = await sendBring(deps, MOI, AUTRE);
  return { ...w, deps, fines, bringId: sent.ok ? sent.data.bringId : '' };
}

describe('#25268 — un Bring arrêté par son destinataire dit « Je vais bien »', () => {
  it('le destinataire l’arrête : une annonce, pour la paire du Bring', async () => {
    const { deps, fines, bringId } = await rung();

    await stopBring(deps, AUTRE, bringId);

    expect(fines).toEqual([{ fromUserId: MOI, toUserId: AUTRE }]);
  });

  it('deux arrêts croisés du destinataire : une seule annonce', async () => {
    const { deps, fines, bringId } = await rung();

    await Promise.all([stopBring(deps, AUTRE, bringId), stopBring(deps, AUTRE, bringId)]);

    expect(fines).toHaveLength(1);
  });

  it('l’expéditeur annule : rien', async () => {
    const { deps, fines, bringId } = await rung();

    await stopBring(deps, MOI, bringId);

    expect(fines).toEqual([]);
  });

  it('le destinataire BLOQUE l’expéditeur : rien, le bloqué n’apprend rien de plus', async () => {
    const { deps, fines } = await rung();

    await stopBringsOnBlock(deps, { blockerId: AUTRE, blockedId: MOI, scope: 'user' });

    expect(fines).toEqual([]);
  });

  it('un rappel qui lève ne casse pas l’arrêt', async () => {
    const { deps, bringId, emits } = await rung(() => {
      throw new Error('boom');
    });

    await expect(stopBring(deps, AUTRE, bringId)).resolves.toMatchObject({ ok: true, status: 200 });
    expect(emits.filter((e) => e.endsWith(':bring:stopped'))).toHaveLength(2);
  });
});
