/**
 * #23366 — un Bring qui a sonné ne s'annonce arrêté qu'UNE fois, même quand deux arrêts se croisent.
 *
 * Le destinataire supprime le Bring au moment où un blocage est posé, ou le supprime depuis deux
 * appareils : chaque arrêt lit le Bring en vol avant que l'autre l'efface. La phase (#23346) est la
 * prise atomique : un seul arrêt y lit « a sonné » et l'annonce ; l'autre y lit « arrêté », sait que
 * l'arrêt est déjà décidé, et se tait — ni socket, ni push.
 *
 * @jest-environment node
 */
import { describe, it, expect } from '@jest/globals';
import { sendBring, stopBring, stopBringsOnBlock } from '../../../../services/bring/bringService';
import { AUTRE, MOI } from '../../../helpers/relation-app';
import { world } from '../../../helpers/bring-world';

async function rung() {
  const w = world();
  const sent = await sendBring(w.deps, MOI, AUTRE);
  const bringId = sent.ok ? sent.data.bringId : '';
  w.emits.length = 0;
  w.pushes.length = 0;
  const swaps: string[] = [];
  const cache = { ...w.cache, swapUnlessStrict: async (k: string, v: string, keep: readonly string[]) => { swaps.push(k); return w.cache.swapUnlessStrict(k, v, keep); } };
  return { ...w, deps: { ...w.deps, cache }, bringId, swaps };
}

const stops = (emits: readonly string[]) => emits.filter((e) => e.endsWith(':bring:stopped'));

describe('#23366 — deux arrêts croisés d’un Bring qui a sonné', () => {
  it('deux suppressions du destinataire : un seul « Bring arrêté » par room, une seule vague de pushes', async () => {
    const single = await rung();
    await stopBring(single.deps, AUTRE, single.bringId);
    const { deps, bringId, emits, pushes, swaps } = await rung();

    const [a, b] = await Promise.all([stopBring(deps, AUTRE, bringId), stopBring(deps, AUTRE, bringId)]);

    expect(swaps).toHaveLength(2);
    expect(a).toMatchObject({ ok: true, status: 200 });
    expect(b).toMatchObject({ ok: true, status: 200 });
    expect(stops(emits)).toEqual([`user:${AUTRE}:bring:stopped`, `user:${MOI}:bring:stopped`]);
    expect(pushes).toEqual(single.pushes);
  });

  it('une suppression du destinataire croisée avec son blocage : l’arrêt part une fois, et le bloqué n’apprend rien de plus', async () => {
    const { deps, bringId, emits, swaps } = await rung();

    await Promise.all([
      stopBring(deps, AUTRE, bringId),
      stopBringsOnBlock(deps, { blockerId: AUTRE, blockedId: MOI, scope: 'user' }),
    ]);

    expect(swaps).toHaveLength(2);
    expect(stops(emits).filter((e) => e.startsWith(`user:${AUTRE}:`))).toHaveLength(1);
    expect(stops(emits).filter((e) => e.startsWith(`user:${MOI}:`)).length).toBeLessThanOrEqual(1);
  });

  it('une phase évincée reste dans le doute : l’arrêt s’annonce', async () => {
    const { deps, bringId, emits, cache } = await rung();
    [...cache.store.keys()].filter((k) => k.startsWith('bring:phase:')).forEach((k) => cache.store.delete(k));

    await stopBring(deps, AUTRE, bringId);

    expect(stops(emits)).toEqual([`user:${AUTRE}:bring:stopped`, `user:${MOI}:bring:stopped`]);
  });
});
