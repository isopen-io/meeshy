/**
 * « Créer des Connaissances automatiquement » (#14406) : ni un REMPLACEMENT qui ne
 * nomme pas la clé (`PUT` d'alias, `PATCH ?mode=replace`), ni une RÉINITIALISATION
 * (`DELETE`) ne lèvent le choix stocké de la personne — un refus (RGPD art. 21)
 * moins que tout (contre-audit #14464 C7 et N3). Même mécanisme que « Recevoir
 * des Bring » (`keptWhenUnnamed`, #13936), dont les routes sont témoins ailleurs.
 *
 * @jest-environment node
 */
import { describe, it, expect } from '@jest/globals';
import { columnAfterReplacement, columnAfterReset } from '../../../helpers/rewritten-preferences';

describe('keptWhenUnnamed — la confidentialité garde le choix de la Connaissance automatique', () => {
  it('un remplacement qui ne la nomme pas garde un refus stocké', async () => {
    const doc = await columnAfterReplacement({ category: 'privacy', stored: { showLastSeen: true, autoAcquaintance: false }, named: { showLastSeen: false }, document: { showLastSeen: false } });
    expect(doc).toEqual({ showLastSeen: false, autoAcquaintance: false });
  });

  it('un remplacement qui la NOMME l’emporte', async () => {
    const doc = await columnAfterReplacement({ category: 'privacy', stored: { autoAcquaintance: false }, named: { autoAcquaintance: true }, document: { autoAcquaintance: true } });
    expect(doc).toEqual({ autoAcquaintance: true });
  });

  it('la réinitialisation garde le choix stocké, dans les deux sens', async () => {
    expect(await columnAfterReset({ category: 'privacy', stored: { showLastSeen: false, autoAcquaintance: false } })).toEqual({ autoAcquaintance: false });
    expect(await columnAfterReset({ category: 'privacy', stored: { autoAcquaintance: true } })).toEqual({ autoAcquaintance: true });
  });

  it('sans choix stocké, la confidentialité revient entière aux défauts', async () => {
    expect(await columnAfterReset({ category: 'privacy', stored: { showLastSeen: false } })).toBeNull();
    expect(await columnAfterReset({ category: 'privacy', stored: null })).toBeUndefined();
  });
});
