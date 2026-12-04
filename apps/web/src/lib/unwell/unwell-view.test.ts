import { beforeAll, describe, expect, test } from 'bun:test';

import { loadUnwellCatalog } from '@/lib/i18n-unwell-catalog';

import { liveMine, unwellAnnouncementText, unwellConsentView, unwellGestureOf, unwellHeadline, unwellSentCountText, unwellSentText } from './unwell-view';

/**
 * CE QUE « JE NE ME SENS PAS BIEN » DIT (#18749) — lois pures : « Ne se sent pas bien depuis 14:10 » à l'horloge du
 * LECTEUR, « Vos Sangs sont prévenus depuis 14:10 » pour moi, l'annonce de la pastille, ce que l'accord permet, et ce
 * que le geste offre. Le fuseau est épinglé : le témoin ne dépend pas du poste.
 */

const PARIS = { timeZone: 'Europe/Paris' } as const;
const NOW = Date.parse('2026-11-30T13:20:00.000Z');
const SINCE = '2026-11-30T13:10:00.000Z';
const VERSION = '2026-11-30';
const GIVEN = { consentedAt: '2026-11-30T08:00:00.000Z', consentVersion: VERSION, currentVersion: VERSION };
const mine = (overrides: Partial<{ since: string; expiresAt: string; servedCount: number }> = {}) => ({ since: SINCE, expiresAt: '2026-12-01T01:10:00.000Z', servedCount: 3, ...overrides });

beforeAll(async () => {
  await loadUnwellCatalog('fr');
  await loadUnwellCatalog('en');
  await loadUnwellCatalog('ar');
});

describe('ce que lit un Sang', () => {
  test('« Ne se sent pas bien depuis 14:10 », à l’horloge et au format du lecteur', () => {
    expect(unwellHeadline({ since: SINCE }, 'fr', { now: NOW, ...PARIS })).toBe('Ne se sent pas bien depuis 14:10');
    expect(unwellHeadline({ since: SINCE }, 'en', { now: NOW, ...PARIS }).replace(/\s/g, ' ')).toBe('Not feeling well since 02:10 PM');
  });

  test('la veille, le jour se dit aussi', () => {
    const tomorrow = Date.parse('2026-12-01T00:30:00.000Z');
    expect(unwellHeadline({ since: SINCE }, 'fr', { now: tomorrow, ...PARIS })).toBe('Ne se sent pas bien depuis lundi 14:10');
  });

  test('la pastille, nommée ou non, sans genre', () => {
    expect(unwellAnnouncementText('fr', { name: 'Awa' })).toBe('Awa ne se sent pas bien');
    expect(unwellAnnouncementText('fr', { name: null })).toBe('Un Sang ne se sent pas bien');
  });
});

describe('ce que je lis de mon propre signal', () => {
  test('« Vos Sangs sont prévenus depuis 14:10 », et combien', () => {
    expect(unwellSentText(mine(), 'fr', { now: NOW, ...PARIS })).toBe('Vos Sangs sont prévenus depuis 14:10');
    expect(unwellSentCountText('fr', 3)).toBe('Sangs prévenus : 3');
    expect(unwellSentCountText('ar', 3)).toBe(`أفراد العائلة المنبَّهون: ${new Intl.NumberFormat('ar').format(3)}`);
  });

  test('mon signal expiré ne vit plus', () => {
    expect(liveMine(mine(), NOW)).toEqual(mine());
    expect(liveMine(mine({ expiresAt: '2026-11-30T13:20:00.000Z' }), NOW)).toBeNull();
    expect(liveMine(undefined, NOW)).toBeNull();
  });
});

describe('ce que l’accord permet', () => {
  test('donné sur la version courante : actif', () => {
    expect(unwellConsentView(GIVEN, { minor: false })).toBe('on');
  });

  test('jamais donné : éteint ; donné sur un texte périmé : à redemander', () => {
    expect(unwellConsentView({ consentedAt: null, consentVersion: null, currentVersion: VERSION }, { minor: false })).toBe('off');
    expect(unwellConsentView({ ...GIVEN, consentVersion: '2026-10-01' }, { minor: false })).toBe('stale');
  });

  test('un refus « moins de 15 ans » l’emporte sur tout', () => {
    expect(unwellConsentView({ consentedAt: null, consentVersion: null, currentVersion: VERSION }, { minor: true })).toBe('minor');
  });
});

describe('ce que le geste offre', () => {
  test('sous l’accord, sans signal : « Je ne me sens pas bien »', () => {
    expect(unwellGestureOf({ consent: 'on', mine: null })).toBe('declare');
  });

  test('sous l’accord, signal vivant : « Ça va mieux »', () => {
    expect(unwellGestureOf({ consent: 'on', mine: mine() })).toBe('declared');
  });

  test('sans accord, ou sur un texte périmé : le bouton ouvre l’accord, même si un signal traînait', () => {
    expect(unwellGestureOf({ consent: 'off', mine: null })).toBe('needs-consent');
    expect(unwellGestureOf({ consent: 'stale', mine: mine() })).toBe('needs-consent');
  });

  test('sous 15 ans : aucun bouton', () => {
    expect(unwellGestureOf({ consent: 'minor', mine: null })).toBe('unavailable');
  });
});
