/**
 * LA CELLULE DE DENSITÉ SERVIE (#21321) : le compte par type au seuil et au-dessus, une
 * présence sans type ni compte exact en dessous. Le seuil se juge sur ce qui se PEINT
 * (POST + REEL + STORY) : un STATUS ne fait pas franchir le seuil à un réel isolé.
 *
 * @jest-environment node
 */
import { describe, it, expect } from '@jest/globals';
import { NEARBY_DENSITY_MIN_CELL_COUNT } from '@meeshy/shared/types/nearby-density';
import { serveDensityCell, type RawDensityCell } from '../nearbyDensityCell';

const brute = (over: Partial<RawDensityCell> = {}): RawDensityCell => ({ cellLat: 48.86, cellLng: 2.35, count: 0, ...over });

describe('serveDensityCell', () => {
  it('test_serveDensityCell_singleTypedPost_servesItsExactCountAndType_byDefault', () => {
    expect(serveDensityCell(brute({ count: 1, reel: 1 }))).toEqual({
      cellLat: 48.86, cellLng: 2.35, count: 1, byType: { POST: 0, REEL: 1, STORY: 0, STATUS: 0 },
    });
  });

  it('test_serveDensityCell_typedCountAtThreshold_servesExactCountAndByType', () => {
    expect(serveDensityCell(brute({ count: 3, post: 1, reel: 2, story: 0 }))).toEqual({
      cellLat: 48.86, cellLng: 2.35, count: 3, byType: { POST: 1, REEL: 2, STORY: 0, STATUS: 0 },
    });
  });

  it('test_serveDensityCell_typedCountBelowThreshold_servesPresenceOnly', () => {
    const servie = serveDensityCell(brute({ count: 2, reel: 2 }), 3);
    expect(servie).toEqual({ cellLat: 48.86, cellLng: 2.35, count: 1 });
    expect(Object.keys(servie)).not.toContain('byType');
  });

  it('test_serveDensityCell_twoTypedPlusFiveStatus_staysMasked', () => {
    expect(serveDensityCell(brute({ count: 7, post: 1, reel: 1, story: 0 }), 3)).toEqual({ cellLat: 48.86, cellLng: 2.35, count: 1 });
  });

  it('test_serveDensityCell_statusOnlyCell_staysMaskedInsteadOfAnAllZeroByType', () => {
    expect(serveDensityCell(brute({ count: 3, post: 0, reel: 0, story: 0 }))).toEqual({ cellLat: 48.86, cellLng: 2.35, count: 1 });
  });

  it('test_serveDensityCell_typedAtThresholdWithStatus_keepsTotalCountAndTypedByType', () => {
    expect(serveDensityCell(brute({ count: 5, post: 3, reel: 0, story: 0 }))).toEqual({
      cellLat: 48.86, cellLng: 2.35, count: 5, byType: { POST: 3, REEL: 0, STORY: 0, STATUS: 0 },
    });
  });

  it('test_serveDensityCell_typedCellWithStatus_countsThemUnderTheirOwnKey', () => {
    expect(serveDensityCell(brute({ count: 5, post: 3, status: 2 }))).toEqual({
      cellLat: 48.86, cellLng: 2.35, count: 5, byType: { POST: 3, REEL: 0, STORY: 0, STATUS: 2 },
    });
  });

  it('test_serveDensityCell_statusOnlyCell_staysAPresence_soAnOlderClientKeepsPaintingIt', () => {
    const servie = serveDensityCell(brute({ count: 4, status: 4 }));
    expect(servie).toEqual({ cellLat: 48.86, cellLng: 2.35, count: 1 });
    expect(Object.keys(servie)).not.toContain('byType');
  });

  it('test_serveDensityCell_statusNeverCrossTheThreshold', () => {
    expect(serveDensityCell(brute({ count: 6, reel: 1, status: 5 }), 3)).toEqual({ cellLat: 48.86, cellLng: 2.35, count: 1 });
  });

  it('test_serveDensityCell_rowWithoutTypeCounts_readsAbsenceAsZero', () => {
    expect(serveDensityCell(brute({ count: 12 }))).toEqual({ cellLat: 48.86, cellLng: 2.35, count: 1 });
  });

  it('test_serveDensityCell_customThreshold_isTheOnlyKnobToTurn', () => {
    expect(serveDensityCell(brute({ count: 1, story: 1 }), 1)).toEqual({
      cellLat: 48.86, cellLng: 2.35, count: 1, byType: { POST: 0, REEL: 0, STORY: 1, STATUS: 0 },
    });
    expect(NEARBY_DENSITY_MIN_CELL_COUNT).toBe(1);
  });
});
