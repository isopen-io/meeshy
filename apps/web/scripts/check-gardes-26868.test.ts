import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'bun:test';

/**
 * LES TROIS GARDES DU FIL REPASSENT AU VERT (#26868) — ce que le plan de lot
 * tranche avant de toucher aux gardes elles-mêmes.
 *
 * Les annonces (« Fil chargé » pendant « Recherche… » / « Chargement… », un
 * refus masqué par la fin de chargement) sont déjà corrigées et épinglées par
 * `use-live-announcer.test.tsx` / `use-loaded-announcement.test.tsx` ; ici on
 * ne garde que la preuve que les gardes navigateur les continuent d'exiger.
 * Restent, rouges sur `dev` :
 *
 * 1. les LANGUES servies par `checkThreadMedia` — le contexte est ouvert sans
 *    locale ni langue d'interface, donc un runner anglais sert `en` là où la
 *    loi #26314 (interface d'abord) attend le français au rang 1 ;
 * 2. l'EXTRAIT de lm-4 dans `check-long-message.mjs` — le contexte qui lit la
 *    traduction servie doit poser la même langue d'interface ;
 * 3. le VOILE du menu dans `check-thread-states.mjs` — le jeton `color-mix`
 *    est la loi (#11222) ; Chromium le calcule en `color(srgb 0 0 0 / 0.3)`,
 *    que la regex de la garde, écrite pour `rgba(0, 0, 0, …)`, ne reconnaît
 *    plus. On élargit la reconnaissance, jamais la teinte.
 *
 * Ces témoins lisent les gardes comme des textes parce que la pose EST le
 * comportement en cause : un contexte sans langue d'interface ne produit pas
 * d'erreur, il produit une langue d'interface différente. Les assertions des
 * gardes elles-mêmes (rang 1, extrait traduit, noir du voile) sont épinglées
 * telles quelles — aucune ne doit disparaître pour faire passer le vert.
 */

const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8');

const CHECK_MEDIA = read('./lib/check-media.mjs');
const CHECK_LONG_MESSAGE = read('./check-long-message.mjs');
const CHECK_THREAD_STATES = read('./check-thread-states.mjs');
const CHECK_THREAD_ANCHOR = read('./lib/check-thread-anchor.mjs');
const AUTOMATIC_TRANSLATION = read('./lib/automatic-translation.mjs');

/** La regex que la garde applique au `backgroundColor` calculé du voile. */
const veilPattern = (): RegExp => {
  const line = CHECK_THREAD_STATES.split('\n').find((candidate) => candidate.includes('.test(veil.background)'));
  if (line === undefined) throw new Error('aucune regex sur veil.background dans check-thread-states.mjs');
  const firstSlash = line.indexOf('/');
  const lastSlash = line.lastIndexOf('/');
  if (firstSlash < 0 || lastSlash <= firstSlash) throw new Error(`regex illisible : ${line}`);
  return new RegExp(line.slice(firstSlash + 1, lastSlash));
};

describe('#26868 — « Traduire automatiquement » sert le français au rang 1', () => {
  test('le helper pose la langue d’interface semée ET le choix traduit', () => {
    expect(AUTOMATIC_TRANSLATION).toContain("localStorage.setItem('meeshy.interface-language', interfaceLanguage)");
    expect(AUTOMATIC_TRANSLATION).toContain("data: { translationDisplay: 'translated' }");
  });

  test('checkThreadMedia ouvre son contexte sur la langue d’interface française', () => {
    expect(CHECK_MEDIA).toMatch(/readTranslated\(mediaContext,\s*\{[^}]*interfaceLanguage:\s*'fr'/);
  });

  test('checkThreadMedia continue d’exiger la piste et la transcription françaises de media-2', () => {
    expect(CHECK_MEDIA).toContain("enTrackLanguage === 'fr'");
    expect(CHECK_MEDIA).toContain('le témoin EN sert la piste "fr" au rang 1');
    expect(CHECK_MEDIA).toContain("enTranscriptLang === 'fr'");
    expect(CHECK_MEDIA).toContain('la transcription de media-2, servie en "fr" (rang 1)');
    expect(CHECK_MEDIA).toContain("deTrackLanguage === 'en'");
    expect(CHECK_MEDIA).toContain("deTranscriptLang === 'en'");
  });

  test('check-long-message pose la langue d’interface française avant de lire l’extrait traduit de lm-4', () => {
    const lm4Assertion = CHECK_LONG_MESSAGE.indexOf("translated.text.startsWith('Petit récapitulatif')");
    expect(lm4Assertion).toBeGreaterThan(-1);
    const before = CHECK_LONG_MESSAGE.slice(0, lm4Assertion);
    expect(before).toMatch(/readTranslated\(context,\s*\{[^}]*interfaceLanguage:\s*'fr'/);
  });

  test('check-long-message continue d’exiger l’extrait sur le texte servi, jamais l’original', () => {
    expect(CHECK_LONG_MESSAGE).toContain("translated.text.startsWith('Petit récapitulatif') && !translated.text.includes('Quick recap')");
    expect(CHECK_LONG_MESSAGE).toContain("second.text.includes('jeu de cotes partagé')");
  });
});

describe('#26868 — le voile reste noir à 30 %, dans le format calculé de Chromium', () => {
  test('la regex de la garde reconnaît la forme color(srgb …) calculée', () => {
    const pattern = veilPattern();
    expect(pattern.test('color(srgb 0 0 0 / 0.3)')).toBe(true);
  });

  test('la regex de la garde reconnaît encore la forme rgba(…) historique', () => {
    const pattern = veilPattern();
    expect(pattern.test('rgba(0, 0, 0, 0.3)')).toBe(true);
    expect(pattern.test('rgb(0, 0, 0)')).toBe(true);
  });

  test('la regex de la garde refuse toujours une teinte qui n’est pas du noir', () => {
    const pattern = veilPattern();
    expect(pattern.test('rgba(255, 0, 0, 0.3)')).toBe(false);
    expect(pattern.test('color(srgb 0.1 0 0 / 0.3)')).toBe(false);
    expect(pattern.test('color(srgb 0 0 0.5 / 0.3)')).toBe(false);
    expect(pattern.test('transparent')).toBe(false);
  });

  test('la garde continue d’exiger un voile plein écran qui floute', () => {
    expect(CHECK_THREAD_STATES).toContain('le menu pose un voile plein écran');
    expect(CHECK_THREAD_STATES).toContain('le voile FLOUTE le fond');
    expect(CHECK_THREAD_STATES).toContain('le voile TEINTE le fond');
  });
});

describe('#26868 — un chargement en cours et un refus ne se disent pas « Fil chargé »', () => {
  test('la virtualisation exige « Recherche… » puis « Chargement… » sur la région d’annonce', () => {
    expect(CHECK_THREAD_ANCHOR).toContain("seeking.status === 'Recherche…'");
    expect(CHECK_THREAD_ANCHOR).toContain("loadingNewer.status === 'Chargement…'");
  });
});
