/**
 * #26215 — la clause que la base évalue ne doit écarter PERSONNE que la loi du plancher retient. Chaque forme de
 * participation est jugée par les deux ; une ligne sous plancher que la clause manque est une citation servie à tort.
 *
 * @jest-environment node
 */
import { describe, it, expect } from '@jest/globals';
import { HISTORY_RIGHT_ALWAYS_WRITTEN_SINCE, historyFloorFor, mayHaveFloorAfter, type HistoryFloorJoin } from '../../../services/historyFloor';
import { matchesMongoWhere, type MongoDocument } from '../../helpers/mongo-where';

const AT = new Date('2026-09-29T09:00:00.000Z');
const BEFORE = new Date('2026-09-01T00:00:00.000Z');
const AFTER = new Date('2026-10-10T00:00:00.000Z');

const product = <T extends object>(axes: ReadonlyArray<ReadonlyArray<object>>): T[] =>
  axes.reduce<object[]>((rows, axis) => rows.flatMap((row) => axis.map((part) => ({ ...row, ...part }))), [{}]) as T[];

const rows = product<HistoryFloorJoin & MongoDocument>([
  [{ role: 'member' }, { role: 'admin' }],
  [{ joinedAt: BEFORE }, { joinedAt: AT }, { joinedAt: AFTER }],
  [{}, { historyVisibleFrom: null }, { historyVisibleFrom: BEFORE }, { historyVisibleFrom: AFTER }],
  [{ permissions: {} }, { permissions: { canViewHistory: null } }, { permissions: { canViewHistory: true } }, { permissions: { canViewHistory: false } }],
  [{}, { shareLinkId: null }, { shareLinkId: 'link' }],
  [
    {}, { anonymousSession: null }, { anonymousSession: { shareLinkId: 'link' } }, { anonymousSession: { shareLinkId: 'link', rights: {} } },
    { anonymousSession: { shareLinkId: 'link', rights: { canViewHistory: true } } }, { anonymousSession: { shareLinkId: 'link', rights: { canViewHistory: false } } },
  ],
]);

const links = [null, { allowViewHistory: false }, { allowViewHistory: true }];

describe('mayHaveFloorAfter — un sur-ensemble de la loi, jamais moins', () => {
  it.each([['une date connue', AT], ['une date inconnue', null]] as const)('aucune participation sous plancher ne lui échappe, à %s', (_label, at) => {
    const floored = rows.filter((row) => links.some((link) => {
      const floor = historyFloorFor(row, link);
      return floor !== null && (at === null || floor > at);
    }));

    expect(floored.length).toBeGreaterThan(50);
    expect(floored.filter((row) => !matchesMongoWhere(row, mayHaveFloorAfter(at)))).toEqual([]);
  });

  it('elle écarte ce qui fait le nombre : arrivé avant, ou arrivé tard sans lien ni refus, ou à qui l’historique est ouvert', () => {
    const base = { role: 'member', joinedAt: AFTER, historyVisibleFrom: null, shareLinkId: null, anonymousSession: null };
    const matched = [
      { ...base, permissions: { canViewHistory: true }, shareLinkId: 'link', joinedAt: HISTORY_RIGHT_ALWAYS_WRITTEN_SINCE },
      { ...base, permissions: {} },
      { ...base, permissions: { canViewHistory: false }, joinedAt: BEFORE },
    ].filter((row) => matchesMongoWhere(row, mayHaveFloorAfter(AT)));

    expect(matched).toEqual([]);
  });
});
