/**
 * #14441 (m1) — un REMPLACEMENT des préférences de notification qui ne nomme pas
 * `bringEnabled` ne rouvre pas le Bring que la personne a coupé : la valeur stockée
 * est gardée. Une clé NOMMÉE gagne toujours.
 *
 * @jest-environment node
 */
import { describe, it, expect } from '@jest/globals';
import { keptKeysOf } from '../../../../../routes/me/preferences/preference-registry';
import { columnAfterReplacement } from '../../../../helpers/rewritten-preferences';

const replaced = (stored: Record<string, unknown> | null, named: Record<string, unknown>, document: Record<string, unknown>) =>
  columnAfterReplacement({ category: 'notification', stored, named, document });

describe('un remplacement garde notification.bringEnabled', () => {
  it('absent du corps, coupé au stockage : reste coupé', async () => {
    const out = await replaced({ bringEnabled: false }, { dndEnabled: true }, { dndEnabled: true, bringEnabled: true });
    expect(out).toEqual({ dndEnabled: true, bringEnabled: false });
  });

  it('nommé dans le corps : le corps gagne, rien n’est gardé', async () => {
    const body = { bringEnabled: true, talkieEnabled: true, togetherEnabled: true };
    expect(keptKeysOf('notification', body)).toEqual([]);
    expect(await replaced({ bringEnabled: false }, body, body)).toEqual(body);
  });

  it('talkieEnabled, coupé au stockage et absent du corps : reste coupé', async () => {
    expect(await replaced({ talkieEnabled: false }, {}, { talkieEnabled: true })).toEqual({ talkieEnabled: false });
  });

  it('togetherEnabled (#17023), coupé au stockage et absent du corps : reste coupé', async () => {
    expect(await replaced({ togetherEnabled: false }, {}, { togetherEnabled: true })).toEqual({ togetherEnabled: false });
  });

  it('rien de stocké : le document est rendu tel quel', async () => {
    expect(await replaced(null, {}, { dndEnabled: false })).toEqual({ dndEnabled: false });
  });

  it('une catégorie sans clé gardée est remplacée entière', async () => {
    expect(await columnAfterReplacement({ category: 'audio', stored: { bringEnabled: false }, named: {}, document: { a: 1 } })).toEqual({ a: 1 });
  });
});
