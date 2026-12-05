import { beforeAll, describe, expect, test } from 'bun:test';

import type { SosState } from '@meeshy/shared/types/sos';

import { loadSosCatalog } from '@/lib/i18n-sos-catalog';

import { sosAnnouncementText, sosCardOf, sosMapUrl } from './sos-view';

/**
 * CE QUE LE SOS DIT (#14148, #21115) — à qui il est, depuis quand à l'horloge du LECTEUR, « discret » et « escalade »
 * quand ils s'appliquent, la batterie et la position SEULEMENT quand elles sont servies, les comptes d'accusés, et la
 * phrase de la pastille. Le fuseau est épinglé : le témoin ne dépend pas du poste.
 */

const PARIS = { timeZone: 'Europe/Paris' } as const;
const NOW = Date.parse('2026-12-05T10:05:00.000Z');

const state = (overrides: Partial<SosState> = {}): SosState => ({
  userId: 'b'.repeat(24),
  startedAt: '2026-12-05T10:00:00.000Z',
  expiresAt: '2026-12-05T11:00:00.000Z',
  discreet: false,
  via: 'blood',
  seenCount: 2,
  comingCount: 1,
  myAck: null,
  escalated: false,
  ...overrides,
});

beforeAll(async () => {
  await loadSosCatalog('fr');
  await loadSosCatalog('en');
});

describe('la carte', () => {
  test('sans batterie ni position servies : le nom, l’heure et les comptes', () => {
    expect(sosCardOf(state(), 'fr', { name: 'Awa', now: NOW, ...PARIS })).toEqual({
      title: 'SOS de Awa',
      since: 'Depuis 11:00',
      discreet: null,
      escalation: null,
      battery: null,
      position: null,
      counts: 'Vu : 2 · En route : 1',
    });
  });

  test('un inconnu reste « un proche », jamais inventé', () => {
    expect(sosCardOf(state(), 'fr', { name: null, now: NOW, ...PARIS }).title).toBe('SOS d’un proche');
  });

  test('discret : ne pas l’appeler à voix haute ; reçu en escalade : il le dit', () => {
    const card = sosCardOf(state({ discreet: true, via: 'escalation' }), 'fr', { name: 'Awa', now: NOW, ...PARIS });
    expect(card.discreet).toBe('SOS discret : ne l’appelez pas à voix haute.');
    expect(card.escalation).toBe('Vous le recevez car ses Sangs n’ont pas répondu.');
  });

  test('la batterie, en pourcentage de la langue du lecteur, et sa charge', () => {
    expect(sosCardOf(state({ battery: { level: 12, charging: false } }), 'fr', { name: 'Awa', now: NOW, ...PARIS }).battery?.replace(/\s/g, ' ')).toBe('Batterie : 12 %');
    expect(sosCardOf(state({ battery: { level: 12, charging: true } }), 'en', { name: 'Awa', now: NOW, ...PARIS }).battery).toBe('Battery: 12%, charging');
  });

  test('la position ouvre la carte OpenStreetMap', () => {
    const position = { latitude: 48.85661, longitude: 2.35222, recordedAt: '2026-12-05T10:00:30.000Z' };
    expect(sosCardOf(state({ position }), 'fr', { name: 'Awa', now: NOW, ...PARIS }).position).toEqual({
      label: 'Voir sa position',
      url: 'https://www.openstreetmap.org/?mlat=48.85661&mlon=2.35222#map=17/48.85661/2.35222',
    });
    expect(sosMapUrl({ latitude: -33.8688197, longitude: 151.2092955 })).toBe('https://www.openstreetmap.org/?mlat=-33.86882&mlon=151.20930#map=17/-33.86882/151.20930');
  });
});

describe('la pastille', () => {
  test('le départ et la fin, nommés ou non', () => {
    expect(sosAnnouncementText('fr', { name: 'Awa', kind: 'started' })).toBe('Awa a lancé un SOS');
    expect(sosAnnouncementText('fr', { name: null, kind: 'started' })).toBe('Un proche a lancé un SOS');
    expect(sosAnnouncementText('fr', { name: 'Awa', kind: 'ended' })).toBe('Awa a terminé son SOS');
    expect(sosAnnouncementText('en', { name: null, kind: 'ended' })).toBe('Someone close ended their SOS');
  });
});
