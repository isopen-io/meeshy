import { geoAfterPlaceEdit, parseOriginPosition, resolvePostGeo } from '../postOriginPosition';

const courbevoie = { latitude: 48.8973, longitude: 2.2531, city: 'Courbevoie', countryCode: 'fr' };
const cityCell = { type: 'Point', coordinates: [2.3, 48.9] };
const eiffel = { type: 'Point' as const, coordinates: [2.29, 48.86] as [number, number] };

describe('parseOriginPosition — la position exacte ne s’écrit jamais', () => {
  it('ramène la coordonnée de l’appareil à la cellule de la VILLE', () => {
    expect(parseOriginPosition(courbevoie)).toEqual({ geoPoint: cityCell, city: 'Courbevoie', countryCode: 'FR' });
  });

  it('ré-arrondit une coordonnée déjà arrondie par le client sans la déplacer', () => {
    expect(parseOriginPosition({ latitude: 48.9, longitude: 2.3 })?.geoPoint).toEqual(cityCell);
  });

  it('accepte une origine sans ville ni pays (le web n’a pas de géocodage inverse)', () => {
    expect(parseOriginPosition({ latitude: 48.8973, longitude: 2.2531 })).toEqual({ geoPoint: cityCell, city: null, countryCode: null });
  });

  it('borne une ville trop longue et rejette un pays qui n’est pas un code ISO', () => {
    const parsed = parseOriginPosition({ ...courbevoie, city: 'x'.repeat(500), countryCode: 'France' });
    expect(parsed?.city).toHaveLength(120);
    expect(parsed?.countryCode).toBeNull();
  });

  it.each([null, undefined, 'Paris', [], {}, { latitude: 91, longitude: 0 }, { latitude: Number.NaN, longitude: 2 }])(
    'refuse une origine invalide (%p)',
    (input) => expect(parseOriginPosition(input)).toBeNull(),
  );
});

describe('resolvePostGeo — la carte plante le lieu, sinon la ville', () => {
  const origin = parseOriginPosition(courbevoie);
  const noPlace = { geoPoint: null, geoPrecision: null };

  it('sans lieu, la publication est placée sur sa VILLE d’origine', () => {
    expect(resolvePostGeo({ placed: noPlace, origin, attachesOrigin: true })).toEqual({
      geoPoint: cityCell,
      geoPrecision: 'CITY',
      geoSource: 'ORIGIN',
      originGeoPoint: cityCell,
      originCity: 'Courbevoie',
      originCountryCode: 'FR',
    });
  });

  it('avec un lieu, la carte plante le LIEU et garde l’origine à côté', () => {
    const geo = resolvePostGeo({ placed: { geoPoint: eiffel, geoPrecision: 'NEIGHBORHOOD' }, origin, attachesOrigin: true });
    expect(geo).toMatchObject({ geoPoint: eiffel, geoPrecision: 'NEIGHBORHOOD', geoSource: 'PLACE', originGeoPoint: cityCell });
  });

  it('préférence coupée : ni ville ni point d’origine, le lieu nommé reste', () => {
    expect(resolvePostGeo({ placed: noPlace, origin, attachesOrigin: false })).toEqual({
      geoPoint: null, geoPrecision: null, geoSource: null, originGeoPoint: null, originCity: null, originCountryCode: null,
    });
    expect(resolvePostGeo({ placed: { geoPoint: eiffel, geoPrecision: 'CITY' }, origin, attachesOrigin: false }).geoSource).toBe('PLACE');
  });

  it('ni lieu ni origine : la publication n’est pas sur la carte', () => {
    expect(resolvePostGeo({ placed: noPlace, origin: null, attachesOrigin: true }).geoPoint).toBeNull();
  });
});

describe('geoAfterPlaceEdit — retirer le lieu rend la publication à sa ville', () => {
  it('lieu retiré + origine connue ⇒ retour à la ville', () => {
    expect(geoAfterPlaceEdit({ geoPoint: null, geoPrecision: null }, cityCell)).toEqual({ geoPoint: cityCell, geoPrecision: 'CITY', geoSource: 'ORIGIN' });
  });

  it('lieu retiré sans origine ⇒ la publication quitte la carte', () => {
    expect(geoAfterPlaceEdit({ geoPoint: null, geoPrecision: null }, null).geoPoint).toBeNull();
  });

  it('lieu changé ⇒ le lieu reprend la main', () => {
    expect(geoAfterPlaceEdit({ geoPoint: eiffel, geoPrecision: 'NEIGHBORHOOD' }, cityCell).geoSource).toBe('PLACE');
  });

  it('une origine stockée malformée ou trop fine est ré-arrondie, jamais servie telle quelle', () => {
    expect(geoAfterPlaceEdit({ geoPoint: null, geoPrecision: null }, { coordinates: [2.2531, 48.8973] }).geoPoint).toEqual(cityCell);
    expect(geoAfterPlaceEdit({ geoPoint: null, geoPrecision: null }, { coordinates: 'x' }).geoPoint).toBeNull();
  });
});
