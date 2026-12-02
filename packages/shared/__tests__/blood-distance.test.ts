import { describe, expect, it } from 'vitest';
import {
  BLOOD_DISTANCE_CONFIG,
  bloodDistanceClearedEventDataSchema,
  bloodDistanceSnapshotSchema,
  bloodDistanceUpdatedEventDataSchema,
} from '../types/blood-distance';
import { SERVER_EVENTS } from '../types/socketio-events';
import { greatCircleMeters, sameServedDistance, servedBloodDistance } from '../utils/blood-distance';

const PARIS = { latitude: 48.8566, longitude: 2.3522 };
const LYON = { latitude: 45.764, longitude: 4.8357 };
const USER = '6400000000000000000000b1';

describe('la distance du grand cercle (haversine)', () => {
  it('est nulle entre un point et lui-même', () => {
    expect(greatCircleMeters(PARIS, PARIS)).toBe(0);
  });

  it('rend Paris–Lyon à environ 392 km, dans les deux sens', () => {
    expect(greatCircleMeters(PARIS, LYON)).toBeGreaterThan(391_000);
    expect(greatCircleMeters(PARIS, LYON)).toBeLessThan(393_500);
    expect(greatCircleMeters(LYON, PARIS)).toBeCloseTo(greatCircleMeters(PARIS, LYON), 6);
  });

  it('un centième de degré de latitude vaut environ 1 112 m', () => {
    expect(greatCircleMeters({ latitude: 0, longitude: 0 }, { latitude: 0.01, longitude: 0 })).toBeCloseTo(1112, 0);
  });

  it('les antipodes restent bornées par la demi-circonférence', () => {
    expect(greatCircleMeters({ latitude: 0, longitude: 0 }, { latitude: 0, longitude: 180 })).toBeCloseTo(Math.PI * 6_371_000, 0);
  });
});

describe('la distance SERVIE — arrondie, jamais plus précise que nécessaire', () => {
  it('sous 100 m : « tout près », sans chiffre', () => {
    expect(servedBloodDistance({ meters: 0, uncertaintyMeters: 0 })).toEqual({ meters: 0, bucket: 'near' });
    expect(servedBloodDistance({ meters: 99.4, uncertaintyMeters: 20 })).toEqual({ meters: 0, bucket: 'near' });
  });

  it('de 100 m à 1 km : par pas de 100 m', () => {
    expect(servedBloodDistance({ meters: 100, uncertaintyMeters: 10 })).toEqual({ meters: 100, bucket: 'meters' });
    expect(servedBloodDistance({ meters: 437, uncertaintyMeters: 10 })).toEqual({ meters: 400, bucket: 'meters' });
    expect(servedBloodDistance({ meters: 451, uncertaintyMeters: 10 })).toEqual({ meters: 500, bucket: 'meters' });
  });

  it('un arrondi qui atteint 1 km passe au kilomètre', () => {
    expect(servedBloodDistance({ meters: 962, uncertaintyMeters: 10 })).toEqual({ meters: 1000, bucket: 'km' });
  });

  it('de 1 à 10 km : au dixième de kilomètre', () => {
    expect(servedBloodDistance({ meters: 3_214, uncertaintyMeters: 10 })).toEqual({ meters: 3_200, bucket: 'km' });
    expect(servedBloodDistance({ meters: 9_949, uncertaintyMeters: 10 })).toEqual({ meters: 9_900, bucket: 'km' });
  });

  it('au-delà de 10 km : au kilomètre entier', () => {
    expect(servedBloodDistance({ meters: 9_980, uncertaintyMeters: 10 })).toEqual({ meters: 10_000, bucket: 'km' });
    expect(servedBloodDistance({ meters: 392_480, uncertaintyMeters: 10 })).toEqual({ meters: 392_000, bucket: 'km' });
  });

  it('une incertitude de plus de 100 m élargit le pas au kilomètre entier, jamais sous 1 km', () => {
    expect(servedBloodDistance({ meters: 640, uncertaintyMeters: 300 })).toEqual({ meters: 1000, bucket: 'km' });
    expect(servedBloodDistance({ meters: 3_214, uncertaintyMeters: 150 })).toEqual({ meters: 3_000, bucket: 'km' });
  });

  it('une distance sous sa propre incertitude n\'est pas servie — ni chiffre, ni « tout près »', () => {
    expect(servedBloodDistance({ meters: 250, uncertaintyMeters: 300 })).toBeNull();
    expect(servedBloodDistance({ meters: 50, uncertaintyMeters: 150 })).toBeNull();
  });

  it('au-delà de 1 km d\'incertitude cumulée, aucune distance', () => {
    expect(servedBloodDistance({ meters: 50_000, uncertaintyMeters: BLOOD_DISTANCE_CONFIG.maxUncertaintyMeters + 1 })).toBeNull();
    expect(servedBloodDistance({ meters: 50_000, uncertaintyMeters: BLOOD_DISTANCE_CONFIG.maxUncertaintyMeters })).toEqual({ meters: 50_000, bucket: 'km' });
  });

  it('une mesure illisible n\'est pas servie', () => {
    expect(servedBloodDistance({ meters: Number.NaN, uncertaintyMeters: 0 })).toBeNull();
    expect(servedBloodDistance({ meters: -1, uncertaintyMeters: 0 })).toBeNull();
    expect(servedBloodDistance({ meters: 500, uncertaintyMeters: Number.NaN })).toBeNull();
  });

  it('deux mesures qui s\'arrondissent pareil sont la même distance servie', () => {
    const a = servedBloodDistance({ meters: 3_214, uncertaintyMeters: 10 });
    const b = servedBloodDistance({ meters: 3_180, uncertaintyMeters: 10 });
    const c = servedBloodDistance({ meters: 3_260, uncertaintyMeters: 10 });
    expect(sameServedDistance(a, b)).toBe(true);
    expect(sameServedDistance(a, c)).toBe(false);
    expect(sameServedDistance(null, a)).toBe(false);
  });
});

describe('le contrat de fil', () => {
  it('blood-distance:updated et blood-distance:cleared, dans user:<lecteur>', () => {
    expect(SERVER_EVENTS.BLOOD_DISTANCE_UPDATED).toBe('blood-distance:updated');
    expect(SERVER_EVENTS.BLOOD_DISTANCE_CLEARED).toBe('blood-distance:cleared');
  });

  it('l\'état servi ne porte que l\'identité, la distance arrondie et ses dates — aucune coordonnée', () => {
    const state = { userId: USER, distance: { meters: 3_200, bucket: 'km' }, measuredAt: '2026-11-30T10:00:00.000Z', expiresAt: '2026-11-30T11:00:00.000Z' };
    expect(bloodDistanceUpdatedEventDataSchema.parse({ userId: USER, state })).toEqual({ userId: USER, state });
    expect(bloodDistanceSnapshotSchema.parse({ items: [state] })).toEqual({ items: [state] });
    expect(bloodDistanceClearedEventDataSchema.parse({ userId: USER })).toEqual({ userId: USER });
    expect(() => bloodDistanceSnapshotSchema.parse({ items: [{ ...state, distance: { meters: 3_200, bucket: 'miles' } }] })).toThrow();
  });

  it('la fraîcheur reprend celle de la proximité du Sang : une heure', () => {
    expect(BLOOD_DISTANCE_CONFIG.freshMinutes).toBe(60);
  });
});
