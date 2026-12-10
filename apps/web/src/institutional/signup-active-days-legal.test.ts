import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';

import {
  GAME_BASELINE_MIN_CELL_ACCOUNTS,
  SIGNUP_ACTIVE_DAYS_LAST_OFFSET,
  SIGNUP_ACTIVE_DAYS_RETENTION_DAYS,
} from '@meeshy/shared/types/game-baseline';

import { PAGE_PRIVACY } from './privacy';
import { pageText } from './text';

/**
 * LES JOURS D'ACTIVITÉ DES TRENTE PREMIERS JOURS SONT ANNONCÉS (#20637, suite de #20620).
 *
 * La passerelle garde, par compte, les jours où il a été actif pendant ses trente premiers jours
 * (`User.signupActiveDays`) pour mesurer le retour au jour N. Une politique qui ne le dit que par
 * « améliorer l'expérience » promet moins qu'elle ne fait (RGPD art. 13(1)(c) et (d)). Le témoin
 * lit les bornes dans `@meeshy/shared` : si le code change la durée, la phrase doit suivre.
 */
const RETENTION_WEEKS = SIGNUP_ACTIVE_DAYS_RETENTION_DAYS / 7;
const FRENCH_NUMBERS: Readonly<Record<number, string>> = { 10: 'dix', 14: 'quatorze', 30: 'trente' };

describe('la politique de confidentialité nomme les jours d’activité des trente premiers jours', () => {
  const privacy = pageText(PAGE_PRIVACY);

  test('elle dit ce qui est gardé : les jours d’usage des trente premiers jours, sans heure ni contenu', () => {
    expect(privacy).toMatch(new RegExp(`${FRENCH_NUMBERS[SIGNUP_ACTIVE_DAYS_LAST_OFFSET]} premiers jours[^.]*jours où vous avez utilisé Meeshy`));
    expect(privacy).toMatch(/jours où vous avez utilisé Meeshy[^.]*sans heure ni contenu/);
  });

  test('elle dit pourquoi, et sur quelle base : mesurer le retour des nouveaux venus, par intérêt légitime', () => {
    expect(privacy).toMatch(/mesurer si les nouveaux venus reviennent/);
    expect(privacy).toMatch(/intérêt légitime/);
  });

  test('elle dit la durée que le code applique', () => {
    expect(RETENTION_WEEKS).toBe(14);
    expect(privacy).toMatch(new RegExp(`effacés ${FRENCH_NUMBERS[RETENTION_WEEKS]} semaines après votre inscription`));
  });

  test('elle dit que seuls des totaux par semaine d’inscription en sortent, et le seuil qui tait les petites semaines', () => {
    expect(privacy).toMatch(/totaux par semaine d'inscription/);
    expect(privacy).toMatch(new RegExp(`moins de ${FRENCH_NUMBERS[GAME_BASELINE_MIN_CELL_ACCOUNTS]} comptes`));
  });

  test('elle dit comment s’y opposer, par le réglage que la passerelle lit', () => {
    expect(privacy).toMatch(/vous y opposer[^.]*« Analytique »[^.]*Confidentialité/);
    expect(privacy).toMatch(/plus aucun jour ne s'ajoute/);
  });

  test('la date de mise à jour suit la modification', () => {
    expect(PAGE_PRIVACY.mention).toBe('Dernière mise à jour : 10 décembre 2026');
  });
});

describe('le registre des traitements du Jeu porte la fiche des jours d’activité', () => {
  const ROOT = new URL('../../../../', import.meta.url);
  const registry = readFileSync(new URL('docs/product/jeu-meeshy-conformite-2026-10-05.md', ROOT), 'utf8');

  test('une sixième fiche nomme le traitement, sa finalité, sa base, sa durée, ses destinataires et l’opposition', () => {
    const fiche = registry.split('\n').find((line) => line.includes('Sixième fiche')) ?? '';
    expect(fiche).toContain('signupActiveDays');
    expect(fiche).toMatch(/retour au jour N/);
    expect(fiche).toMatch(/art\. 6\.1\.f/);
    expect(fiche).toContain(`${SIGNUP_ACTIVE_DAYS_RETENTION_DAYS} jours`);
    expect(fiche).toMatch(/[Dd]estinataires/);
    expect(fiche).toContain('analyticsConsentWithdrawnAt');
  });

  test('la mise en balance et la qualification de l’agrégat sont posées au juriste humain', () => {
    const juriste = registry.slice(registry.indexOf("## 6. Ce qu'un juriste humain doit trancher"));
    expect(juriste).toMatch(/jours d'activité des trente premiers jours/);
    expect(juriste).toMatch(/considérant 26/);
  });
});
