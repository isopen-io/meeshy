/**
 * #14405 — lecteurs de `transitions` après compaction : la première montée
 * vers un niveau porte le niveau dans `to`, pas dans `from` ; la dernière
 * baisse depuis BLOOD reste la preuve du Sang.
 *
 * @jest-environment node
 */
import { describe, it, expect } from '@jest/globals';
import { amisPresentsOuPasses, lienSangDepuis } from '../../../../services/friendship';
import { relationStore } from '../../../helpers/user-relation-store';

const SUBJECT = '5'.repeat(24);
const OTHER = 'a'.repeat(24);
const LOW = '5f0000000000000000000001';
const HIGH = '5f0000000000000000000002';
const at = new Date('2026-10-01T10:00:00Z');

describe('amisPresentsOuPasses — historique compacté', () => {
  it('une paire dont la seule preuve d’Ami est la première montée gardée (to = FRIEND, accords retombés à PUBLIC) compte', async () => {
    const store = relationStore({
      relations: [{
        id: 'aa0000000000000000000001', userLowId: SUBJECT, userHighId: OTHER,
        grantedByLow: 'PUBLIC', grantedByHigh: 'PUBLIC',
        transitions: [{ actorId: SUBJECT, from: 'PUBLIC', to: 'FRIEND', at }],
      }],
    });

    expect(await amisPresentsOuPasses(store.prisma as never, SUBJECT)).toEqual([OTHER]);
  });

  it('une première montée vers Connaissance seule ne fait pas un ami passé', async () => {
    const store = relationStore({
      relations: [{
        id: 'aa0000000000000000000001', userLowId: SUBJECT, userHighId: OTHER,
        grantedByLow: 'PUBLIC', grantedByHigh: 'PUBLIC',
        transitions: [{ actorId: SUBJECT, from: 'PUBLIC', to: 'ACQUAINTANCE', at }],
      }],
    });

    expect(await amisPresentsOuPasses(store.prisma as never, SUBJECT)).toEqual([]);
  });
});

describe('lienSangDepuis — historique compacté', () => {
  const seeded = (transitions: unknown[], grantedByLow = 'PUBLIC', grantedByHigh = 'PUBLIC') =>
    relationStore({
      relations: [{
        id: 'aa0000000000000000000001', userLowId: LOW, userHighId: HIGH,
        grantedByLow, grantedByHigh, transitions,
      }],
    });

  it('la dernière baisse depuis BLOOD gardée suffit, même après retour à PUBLIC', async () => {
    const store = seeded([
      { actorId: LOW, from: 'PUBLIC', to: 'BLOOD', at: new Date('2026-10-01T10:00:00Z'), cause: 'explicit' },
      { actorId: LOW, from: 'BLOOD', to: 'CLOSE', at: new Date('2026-10-02T10:00:00Z'), cause: 'explicit' },
    ]);

    expect(await lienSangDepuis(store.prisma as never, LOW, HIGH, new Date('2026-10-01T00:00:00Z'))).toBe(true);
  });

  it('une baisse depuis BLOOD antérieure à `since` ne qualifie plus', async () => {
    const store = seeded([
      { actorId: LOW, from: 'PUBLIC', to: 'BLOOD', at: new Date('2026-10-01T10:00:00Z'), cause: 'explicit' },
      { actorId: LOW, from: 'BLOOD', to: 'CLOSE', at: new Date('2026-10-02T10:00:00Z'), cause: 'explicit' },
    ]);

    expect(await lienSangDepuis(store.prisma as never, LOW, HIGH, new Date('2026-10-03T00:00:00Z'))).toBe(false);
  });
});
