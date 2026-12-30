import { describe, expect, test } from 'bun:test';

import type { RelationLevel } from '@meeshy/shared/types/relation';
import { resolveProfileCircleView, type ProfileCircleView } from '@meeshy/shared/utils/profile-circle-view';

import type { RelationLink } from '@/lib/api/relations';

import { circleSheetOf } from './circle-sheet';

/**
 * LA FEUILLE « NOTRE CERCLE » (#19339), la présentation pure : aucun niveau n'est décidé ici, tout vient du
 * verdict servi. Ce qui est fermé n'y est pas énuméré (loi 4, #19674) : seul le cercle suivant est dit.
 */

const viewOf = (viewer: RelationLevel, target: RelationLevel = viewer, blocked = false): ProfileCircleView =>
  resolveProfileCircleView({
    viewerId: 'me',
    targetId: 'leo',
    grantedByViewer: viewer,
    grantedByTarget: target,
    sharesCommunity: false,
    blockedEitherWay: blocked,
    viewerMinor: 'adult',
    targetMinor: 'adult',
  });

const linkOf = (effectiveLevel: RelationLevel, grantedByMe: RelationLevel = effectiveLevel): RelationLink => ({
  userId: 'leo',
  effectiveLevel,
  grantedByMe,
  since: null,
  progress: { activeWeeks: 0, needed: null, missing: [] },
  eligibleFor: null,
});

const servedSheet = (viewer: RelationLevel, target: RelationLevel = viewer, links: { readonly judged?: RelationLink; readonly current?: RelationLink } = {}) => {
  const sheet = circleSheetOf({ kind: 'served', view: viewOf(viewer, target) }, links);
  if (sheet.kind !== 'served') throw new Error('attendu un modèle servi');
  return sheet;
};

describe('les deux accords et le niveau commun', () => {
  test('mon accord est Proche, le commun reste Ami, et c’est l’autre qui doit accorder', () => {
    const { ladder, next } = servedSheet('CLOSE', 'FRIEND');
    expect(ladder).toEqual({ level: 'FRIEND', grantedByViewer: 'CLOSE', grantedByTarget: 'FRIEND', missing: { level: 'CLOSE', byViewer: false, byTarget: true } });
    expect(next?.level).toBe('CLOSE');
  });

  test('ce qui manque est lu des deux côtés', () => {
    expect(servedSheet('ACQUAINTANCE', 'FRIEND').ladder.missing).toEqual({ level: 'FRIEND', byViewer: true, byTarget: false });
    expect(servedSheet('ACQUAINTANCE').ladder.missing).toEqual({ level: 'FRIEND', byViewer: true, byTarget: true });
  });
});

describe('ce que le niveau ouvre, et le cercle suivant', () => {
  test('un Proche a le talkie et Ensemble ; Sang accordé par moi seul reste le cercle suivant', () => {
    const { opened, next } = servedSheet('BLOOD', 'CLOSE');
    expect(opened).toContain('talkie');
    expect(opened).toContain('together');
    expect(next?.level).toBe('BLOOD');
  });

  test('un Ami a Bring ; le talkie n’est dit que par le cercle suivant', () => {
    const { opened, next } = servedSheet('FRIEND');
    expect(opened).toContain('bring');
    expect(opened).not.toContain('talkie');
    expect(next?.opens).toContain('talkie');
  });

  test('au Sang, plus rien à gagner', () => {
    const { ladder, next } = servedSheet('BLOOD');
    expect(next).toBeNull();
    expect(ladder.missing).toBeNull();
  });
});

describe('descendre se voit au geste, avant que le verdict soit relu', () => {
  test('le lien baissé fait descendre le niveau, l’accord et ce qui est ouvert', () => {
    const { ladder, opened, next } = servedSheet('CLOSE', 'CLOSE', { judged: linkOf('CLOSE'), current: linkOf('FRIEND') });
    expect(ladder).toEqual({ level: 'FRIEND', grantedByViewer: 'FRIEND', grantedByTarget: 'CLOSE', missing: { level: 'CLOSE', byViewer: true, byTarget: false } });
    expect(opened).not.toContain('talkie');
    expect(next).toBeNull();
  });

  test('le lien rendu après un refus rend la feuille d’avant', () => {
    const judged = linkOf('CLOSE');
    expect(servedSheet('CLOSE', 'CLOSE', { judged, current: { ...judged } })).toEqual(servedSheet('CLOSE'));
  });

  test('un lien qui arrive en cache sans rien à comparer ne corrige pas le verdict', () => {
    expect(servedSheet('CLOSE', 'CLOSE', { current: linkOf('FRIEND') })).toEqual(servedSheet('CLOSE'));
  });
});

describe('sans verdict servi, rien n’est inventé', () => {
  test('en attente, ancien serveur, cible bloquée', () => {
    expect(circleSheetOf({ kind: 'pending' }, {})).toEqual({ kind: 'pending' });
    expect(circleSheetOf({ kind: 'legacy' }, {})).toEqual({ kind: 'legacy' });
    expect(circleSheetOf({ kind: 'served', view: viewOf('CLOSE', 'CLOSE', true) }, {})).toEqual({ kind: 'legacy' });
  });
});
