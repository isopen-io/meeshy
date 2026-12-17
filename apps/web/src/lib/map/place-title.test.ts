import { describe, expect, test } from 'bun:test';

import { PLACE_LEVELS, placeCacheKey, placeFallbackOrder, placeLevelOf, placeMeshDegrees, resolvePlaceTitle, type PlaceParts } from './place-title';

const PARIS: PlaceParts = { country: 'France', region: 'Île-de-France', city: 'Paris', district: 'Le Marais', landmark: 'Place des Vosges' };

describe('le grain du titre de lieu se lit au rayon du cadre (#24074, miroir de UnifiedMapPlaceTitle d’iOS)', () => {
  test('les seuils : 400 km le pays, 60 la région, 6 la ville, 0,8 le quartier, en deçà le lieu d’intérêt', () => {
    expect(placeLevelOf(1200)).toBe('country');
    expect(placeLevelOf(400)).toBe('country');
    expect(placeLevelOf(399.9)).toBe('region');
    expect(placeLevelOf(60)).toBe('region');
    expect(placeLevelOf(59.9)).toBe('city');
    expect(placeLevelOf(6)).toBe('city');
    expect(placeLevelOf(5.9)).toBe('district');
    expect(placeLevelOf(0.8)).toBe('district');
    expect(placeLevelOf(0.79)).toBe('landmark');
  });

  test('un rayon illisible rend le pays', () => {
    expect(placeLevelOf(Number.NaN)).toBe('country');
    expect(placeLevelOf(Number.POSITIVE_INFINITY)).toBe('country');
  });

  test('l’ordre de repli : le grain voulu, les plus larges du plus proche au pays, puis les plus fins', () => {
    expect(placeFallbackOrder('district')).toEqual(['district', 'city', 'region', 'country', 'landmark']);
    expect(placeFallbackOrder('country')).toEqual(['country', 'region', 'city', 'district', 'landmark']);
    expect(placeFallbackOrder('landmark')).toEqual(['landmark', 'district', 'city', 'region', 'country']);
    expect(PLACE_LEVELS).toEqual(['country', 'region', 'city', 'district', 'landmark']);
  });
});

describe('le nom servi au grain du zoom', () => {
  test('chaque grain rend son nom', () => {
    expect(resolvePlaceTitle({ radiusKm: 900, parts: PARIS })).toEqual({ level: 'country', text: 'France' });
    expect(resolvePlaceTitle({ radiusKm: 120, parts: PARIS })).toEqual({ level: 'region', text: 'Île-de-France' });
    expect(resolvePlaceTitle({ radiusKm: 12, parts: PARIS })).toEqual({ level: 'city', text: 'Paris' });
    expect(resolvePlaceTitle({ radiusKm: 2, parts: PARIS })).toEqual({ level: 'district', text: 'Le Marais' });
    expect(resolvePlaceTitle({ radiusKm: 0.3, parts: PARIS })).toEqual({ level: 'landmark', text: 'Place des Vosges' });
  });

  test('un quartier absent cède à la ville, jamais au lieu d’intérêt', () => {
    expect(resolvePlaceTitle({ radiusKm: 2, parts: { ...PARIS, district: undefined } })).toEqual({ level: 'city', text: 'Paris' });
    expect(resolvePlaceTitle({ radiusKm: 0.3, parts: { country: 'France', city: 'Paris' } })).toEqual({ level: 'city', text: 'Paris' });
  });

  test('sans rien de plus large, le grain plus fin le plus proche', () => {
    expect(resolvePlaceTitle({ radiusKm: 900, parts: { city: 'Paris', landmark: 'Louvre' } })).toEqual({ level: 'city', text: 'Paris' });
  });

  test('un nom vide ou blanc compte pour absent', () => {
    expect(resolvePlaceTitle({ radiusKm: 12, parts: { country: 'France', city: '   ' } })).toEqual({ level: 'country', text: 'France' });
    expect(resolvePlaceTitle({ radiusKm: 12, parts: { city: '  Lyon ' } })).toEqual({ level: 'city', text: 'Lyon' });
  });

  test('en mer, l’étendue d’eau, au grain voulu ; sans rien, aucun titre', () => {
    expect(resolvePlaceTitle({ radiusKm: 900, parts: { water: 'Océan Atlantique' } })).toEqual({ level: 'country', text: 'Océan Atlantique' });
    expect(resolvePlaceTitle({ radiusKm: 900, parts: {} })).toBeNull();
  });
});

describe('la maille de la mémoire', () => {
  test('1°, 0,25°, 0,05°, 0,01°, 0,002° selon le grain', () => {
    expect(PLACE_LEVELS.map(placeMeshDegrees)).toEqual([1, 0.25, 0.05, 0.01, 0.002]);
  });

  test('un centre qui bouge sous la maille de son grain garde sa clé ; au-delà, ou à un autre grain, non', () => {
    const paris = { latitude: 48.8566, longitude: 2.3522 };
    expect(placeCacheKey(paris, 'city')).toBe(placeCacheKey({ latitude: 48.86, longitude: 2.36 }, 'city'));
    expect(placeCacheKey(paris, 'city')).not.toBe(placeCacheKey({ latitude: 48.95, longitude: 2.3522 }, 'city'));
    expect(placeCacheKey(paris, 'city')).not.toBe(placeCacheKey(paris, 'district'));
  });
});
