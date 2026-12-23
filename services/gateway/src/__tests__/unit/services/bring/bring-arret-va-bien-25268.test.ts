/**
 * #26042 (remplace la partie Bring de #25268) — « quand on touche "Arrêter" on arrête sans rien » : seul `bring:stopped`
 * part. Une RÉPONSE, elle, se dit une seule fois, et seul le destinataire répond ; un rappel qui lève ne casse ni la
 * sonnerie ni l'arrêt.
 *
 * @jest-environment node
 */
import { describe, it, expect } from '@jest/globals';
import { sendBring, stopBring, stopBringsOnBlock, type BringSpokenPhrase } from '../../../../services/bring/bringService';
import { AUTRE, MOI } from '../../../helpers/relation-app';
import { world } from '../../../helpers/bring-world';

async function rung(onPhrase?: (spoken: BringSpokenPhrase) => void) {
  const w = world();
  const phrases: BringSpokenPhrase[] = [];
  const deps = { ...w.deps, onPhrase: onPhrase ?? ((spoken: BringSpokenPhrase) => { phrases.push(spoken); }) };
  const sent = await sendBring(deps, MOI, AUTRE);
  return { ...w, deps, phrases, bringId: sent.ok ? sent.data.bringId : '' };
}

describe('#26042 — « Arrêter » arrête sans rien', () => {
  it('le destinataire arrête, sans réponse : la sonnerie cesse des deux côtés, rien n’est dit', async () => {
    const { deps, phrases, emits, bringId } = await rung();
    await stopBring(deps, AUTRE, bringId);
    expect(emits.filter((e) => e.endsWith(':bring:stopped'))).toHaveLength(2);
    expect(phrases).toEqual([]);
  });

  it('deux réponses croisées : une seule est dite, et une seule est rendue comme retenue', async () => {
    const { deps, phrases, bringId } = await rung();
    const outcomes = await Promise.all([stopBring(deps, AUTRE, bringId, 'yep'), stopBring(deps, AUTRE, bringId, 'coming')]);
    expect(phrases).toHaveLength(1);
    const kept = outcomes.flatMap((o) => (o.ok && o.data.reply ? [o.data.reply] : []));
    expect(kept).toEqual([phrases[0].phrase]);
  });

  it('l’expéditeur qui « répond » annule : rien n’est dit', async () => {
    const { deps, phrases, bringId } = await rung();
    const outcome = await stopBring(deps, MOI, bringId, 'ok');
    expect(outcome.ok && Object.keys(outcome.data)).toEqual(['bringId', 'stopped']);
    expect(phrases).toEqual([]);
  });

  it('le destinataire BLOQUE l’expéditeur : rien n’est dit', async () => {
    const { deps, phrases } = await rung();
    await stopBringsOnBlock(deps, { blockerId: AUTRE, blockedId: MOI, scope: 'user' });
    expect(phrases).toEqual([]);
  });

  it('un rappel qui lève ne casse ni la sonnerie ni l’arrêt', async () => {
    const boom = () => { throw new Error('boom'); };
    const { deps, bringId, emits } = await rung(boom);
    await expect(sendBring({ ...world().deps, onPhrase: boom }, MOI, AUTRE, 'need_help')).resolves.toMatchObject({ ok: true, status: 201 });
    await expect(stopBring(deps, AUTRE, bringId, 'ok')).resolves.toMatchObject({ ok: true, status: 200, data: { reply: 'ok' } });
    expect(emits.filter((e) => e.endsWith(':bring:stopped'))).toHaveLength(2);
  });
});
