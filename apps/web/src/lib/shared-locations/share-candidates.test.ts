import { describe, expect, test } from 'bun:test';

import type { RelationLink } from '@/lib/api/relations';

import { EMPTY_ROSTER, type SharedLocationRoster } from './shared-location-roster';
import { SHARE_CANDIDATE_FLOOR, selfViewersOf, shareCandidates, type SharingPerson } from './share-candidates';

/**
 * À QUI PROPOSER MA POSITION, ET QUI ME VOIT DÉJÀ (#21567, #21568 ; iso `UnifiedMapShareCandidates`,
 * `UnifiedMapViewerRecipients` et la fiche « Qui me voit » d'iOS, commit 8af4d076cb).
 */

const id = (char: string): string => char.repeat(24);

const link = (userId: string, effectiveLevel: RelationLink['effectiveLevel']): RelationLink => ({
  userId,
  effectiveLevel,
  grantedByMe: effectiveLevel,
  since: null,
  progress: { activeWeeks: 0, needed: null, missing: [] },
  eligibleFor: null,
});

const directory = new Map<string, SharingPerson>([
  [id('a'), { name: 'Ada', avatar: 'a.png' }],
  [id('b'), { name: 'Bob', avatar: undefined }],
  [id('c'), { name: 'Cyd', avatar: undefined }],
  [id('d'), { name: 'Dan', avatar: undefined }],
  [id('e'), { name: 'Eve', avatar: undefined }],
]);

describe('les candidats de la feuille de partage', () => {
  test('sans personne à proposer : mes cercles d’Ami au Sang, du plus proche au plus lointain, puis par nom', () => {
    const links = [link(id('a'), 'FRIEND'), link(id('b'), 'BLOOD'), link(id('c'), 'CLOSE'), link(id('d'), 'ACQUAINTANCE'), link(id('e'), 'CLOSE')];
    const rows = shareCandidates({ recipients: [], links, directory });
    expect(SHARE_CANDIDATE_FLOOR).toBe('FRIEND');
    expect(rows.map((row) => row.name)).toEqual(['Bob', 'Cyd', 'Eve', 'Ada']);
    expect(rows.map((row) => row.circle)).toEqual(['BLOOD', 'CLOSE', 'CLOSE', 'FRIEND']);
    expect(rows[3]!.avatar).toBe('a.png');
  });

  test('un lien que l’annuaire ne sait pas nommer n’est pas proposé : jamais « Quelqu’un » dans une feuille de choix', () => {
    const rows = shareCandidates({ recipients: [], links: [link(id('f'), 'BLOOD'), link(id('a'), 'FRIEND')], directory });
    expect(rows.map((row) => row.userId)).toEqual([id('a')]);
  });

  test('qui a déjà quelqu’un à proposer le garde', () => {
    const recipients = [{ userId: id('z'), name: 'Zoé', avatar: undefined }];
    expect(shareCandidates({ recipients, links: [link(id('b'), 'BLOOD')], directory })).toBe(recipients);
  });
});

describe('qui me voit', () => {
  const roster: SharedLocationRoster = {
    ...EMPTY_ROSTER,
    entries: {
      [id('a')]: { precision: 'exact', until: 2_000 },
      [id('b')]: { precision: 'city', until: 1_500 },
      [id('f')]: { precision: 'neighborhood', until: 3_000 },
      [id('c')]: { precision: 'city', until: 500 },
    },
  };

  test('chaque destinataire encore en cours, nommé par l’annuaire, sa précision, son échéance et son cercle', () => {
    const rows = selfViewersOf({ roster, now: 1_000, nameOf: (userId) => directory.get(userId) ?? null, circleOf: (userId) => (userId === id('b') ? 'BLOOD' : undefined) });
    expect(rows.map((row) => row.userId)).toEqual([id('b'), id('a'), id('f')]);
    expect(rows[0]).toEqual({ userId: id('b'), name: 'Bob', avatar: undefined, precision: 'city', until: 1_500, circle: 'BLOOD' });
    expect(rows[1]!.name).toBe('Ada');
    expect(rows[2]!.name).toBeNull();
  });
});
