import { describe, expect, test } from 'bun:test';

import {
  meeshyFieldCounterText,
  meeshyFieldCrossing,
  meeshyFieldInk,
  meeshyFieldLedger,
  meeshyFieldLimit,
  meeshyFieldRecipe,
  meeshyFieldShows,
  meeshyFieldTable,
} from './meeshy-field-recipe';

describe('MeeshyField, la table des saisies', () => {
  test('search : recherche, pas de correction, croix seulement', () => {
    expect(meeshyFieldTable.search).toMatchObject({ enterKeyHint: 'search', autocorrect: false, autoCapitalize: 'none', lines: [1, 1] });
  });

  test('token : défaut, pas de correction ; sentence : phrase, correction', () => {
    expect(meeshyFieldTable.token).toMatchObject({ enterKeyHint: 'done', autocorrect: false });
    expect(meeshyFieldTable.sentence).toMatchObject({ enterKeyHint: 'done', autocorrect: true, autoCapitalize: 'sentences' });
  });

  test('paragraph : Retour = ligne, de 3 à 6 lignes puis défilement', () => {
    expect(meeshyFieldTable.paragraph).toMatchObject({ enterKeyHint: 'enter', lines: [3, 6], autoCapitalize: 'sentences' });
  });

  test('numeric : clavier décimal, pas de correction', () => {
    expect(meeshyFieldTable.numeric).toMatchObject({ inputMode: 'decimal', autocorrect: false, lines: [1, 1] });
  });
});

describe('MeeshyField, la recette en valeurs', () => {
  test('fond à 8 % de l’encre, contenu plein, pas de filet hors contraste accru', () => {
    expect(meeshyFieldRecipe({ input: 'token', hasCaption: false, tone: undefined, isEnabled: true, increasedContrast: false })).toMatchObject({
      fillOpacity: 0.08,
      contentOpacity: 1,
      hairlineOpacity: null,
      radius: 'var(--radius-field)',
    });
  });

  test('désactivé : contenu à 40 % ; contraste accru : filet à 60 %', () => {
    expect(meeshyFieldRecipe({ input: 'token', hasCaption: false, tone: undefined, isEnabled: false, increasedContrast: true })).toMatchObject({
      contentOpacity: 0.4,
      hairlineOpacity: 0.6,
    });
  });

  test('numeric : valeur grasse à chiffres tabulaires, marges verticales plus petites', () => {
    expect(meeshyFieldRecipe({ input: 'numeric', hasCaption: true, tone: undefined, isEnabled: true, increasedContrast: false })).toMatchObject({
      valueRole: 'numeric',
      valueWeight: 700,
      paddingBlock: 10,
    });
  });

  test('paragraph : hauteur minimale de 110, ligne de 45 pour les autres', () => {
    expect(meeshyFieldRecipe({ input: 'paragraph', hasCaption: false, tone: undefined, isEnabled: true, increasedContrast: false }).minBlockSize).toBe(110);
    expect(meeshyFieldRecipe({ input: 'token', hasCaption: false, tone: undefined, isEnabled: true, increasedContrast: false }).minBlockSize).toBe(45);
  });

  test('l’encre suit le ton : onLight fonce, theme prend celle du thème, le reste garde celle du média', () => {
    expect(meeshyFieldInk(undefined)).toBe('onMedia');
    expect(meeshyFieldInk('plain')).toBe('onMedia');
    expect(meeshyFieldInk('deep')).toBe('onMedia');
    expect(meeshyFieldInk('onLight')).toBe('onLight');
    expect(meeshyFieldInk('theme')).toBe('themeInk');
  });
});

describe('MeeshyField, ce qui s’affiche', () => {
  test('l’invite n’existe que champ vide et sans légende', () => {
    expect(meeshyFieldShows.prompt({ text: '', caption: undefined })).toBe(true);
    expect(meeshyFieldShows.prompt({ text: 'a', caption: undefined })).toBe(false);
    expect(meeshyFieldShows.prompt({ text: '', caption: 'Légende' })).toBe(false);
  });

  test('la croix n’existe que dans search, avec du texte, hors occupation, champ actif', () => {
    expect(meeshyFieldShows.clear({ input: 'search', text: 'a', isBusy: false, isEnabled: true })).toBe(true);
    expect(meeshyFieldShows.clear({ input: 'token', text: 'a', isBusy: false, isEnabled: true })).toBe(false);
    expect(meeshyFieldShows.clear({ input: 'search', text: '', isBusy: false, isEnabled: true })).toBe(false);
    expect(meeshyFieldShows.clear({ input: 'search', text: 'a', isBusy: true, isEnabled: true })).toBe(false);
    expect(meeshyFieldShows.clear({ input: 'search', text: 'a', isBusy: false, isEnabled: false })).toBe(false);
  });

  test('le compteur en ligne exige une limite, du texte et le placement inline', () => {
    expect(meeshyFieldShows.inlineCounter({ limit: 60, text: 'a', placement: 'inline' })).toBe(true);
    expect(meeshyFieldShows.inlineCounter({ limit: 60, text: 'a', placement: 'hosted' })).toBe(false);
    expect(meeshyFieldShows.inlineCounter({ limit: undefined, text: 'a', placement: 'inline' })).toBe(false);
    expect(meeshyFieldShows.inlineCounter({ limit: 60, text: '', placement: 'inline' })).toBe(false);
  });

  test('« 17 / 60 » avec les chiffres du lecteur, sans séparateur de milliers', () => {
    expect(meeshyFieldCounterText({ count: 17, limit: 60, locale: 'fr-FR' })).toBe('17 / 60');
    expect(meeshyFieldCounterText({ count: 1200, limit: 5000, locale: 'en-US' })).toBe('1200 / 5000');
  });
});

describe('MeeshyField, la loi du plafond', () => {
  test('le compte est en unités UTF-16 : un émoji composé en compte plusieurs', () => {
    expect(meeshyFieldLimit.count('abc')).toBe(3);
    expect(meeshyFieldLimit.count('👍🏽')).toBe(4);
  });

  test('la troncature coupe sur une frontière de graphème, jamais au milieu', () => {
    expect(meeshyFieldLimit.truncate('abcdef', 3)).toBe('abc');
    expect(meeshyFieldLimit.truncate('a👍🏽b', 2)).toBe('a');
    expect(meeshyFieldLimit.truncate('abc', 10)).toBe('abc');
  });

  test('seuil d’alerte à 80 % du plafond', () => {
    expect(meeshyFieldLimit.isNear({ count: 47, limit: 60 })).toBe(false);
    expect(meeshyFieldLimit.isNear({ count: 48, limit: 60 })).toBe(true);
  });

  test('franchissement montant seulement : une fois par passage', () => {
    expect(meeshyFieldCrossing({ from: 47, to: 48, limit: 60 })).toBe('near');
    expect(meeshyFieldCrossing({ from: 48, to: 49, limit: 60 })).toBe(null);
    expect(meeshyFieldCrossing({ from: 59, to: 60, limit: 60 })).toBe('reached');
    expect(meeshyFieldCrossing({ from: 60, to: 60, limit: 60 })).toBe(null);
    expect(meeshyFieldCrossing({ from: 50, to: 40, limit: 60 })).toBe(null);
  });
});

describe('MeeshyField, le brouillon en valeurs', () => {
  test('une frappe au-delà du plafond est coupée et émise coupée', () => {
    const ledger = meeshyFieldLedger.create('abc');
    const edit = meeshyFieldLedger.receive(ledger, 'abcdef', 4);
    expect(edit.edit).toEqual({ value: 'abcd', wasTruncated: true, emits: true, crossing: 'reached' });
    expect(edit.ledger.emitted).toBe('abcd');
  });

  test('l’écho de ce qu’on vient d’émettre ne rappelle rien', () => {
    const ledger = meeshyFieldLedger.create('abc');
    const next = meeshyFieldLedger.receive(ledger, 'abcd', null);
    expect(meeshyFieldLedger.receive(next.ledger, 'abcd', null).edit).toBe(null);
  });

  test('un texte venu de l’hôte remplace le brouillon sans être un pas d’annulation', () => {
    const ledger = meeshyFieldLedger.create('abc');
    const synced = meeshyFieldLedger.resync(ledger, 'xyz');
    expect(synced.changed).toBe(true);
    expect(synced.ledger.emitted).toBe('xyz');
    expect(meeshyFieldLedger.resync(synced.ledger, 'xyz').changed).toBe(false);
  });

  test('commit une seule fois par valeur changée', () => {
    const ledger = meeshyFieldLedger.create('abc');
    const changed = meeshyFieldLedger.commit(ledger, 'abcd');
    expect(changed.value).toBe('abcd');
    expect(meeshyFieldLedger.commit(changed.ledger, 'abcd').value).toBe(null);
  });
});
