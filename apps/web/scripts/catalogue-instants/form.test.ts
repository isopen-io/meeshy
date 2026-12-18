import { describe, expect, test } from 'bun:test';

import { catalogueInstantLineText, type CatalogueInstantLine } from '@meeshy/shared/types/sticker-catalogue-instants';

import { formsOf } from './form';

const lines = (...texts: readonly string[]) => texts.map((text, i) => ({ key: String(i), text }));
const templates = (title: string, ...texts: readonly string[]) => formsOf(title, lines(...texts)).map((choice) => choice.form.template);

describe('une heure écrite en toutes lettres ou dans une phrase se relit en gabarit (#23607)', () => {
  test('les mots du dessin deviennent les jetons de l’heure du titre', () => {
    expect(templates('Heure · mots · 18:45', 'Dix-neuf', 'heures', 'moins le quart')).toEqual(['{Heure}', '{heures}', '{minutes}']);
    expect(templates('Heure · mots · 07:15', 'Sept heures', 'et quart')).toEqual(['{Heure} {heures}', '{minutes}']);
    expect(templates('Heure · mots · 00:00', 'Minuit', 'pile')).toEqual(['{Heure} {heures}', '{minutes}']);
  });

  test('une phrase garde ses mots ; ses chiffres deviennent l’heure et les minutes', () => {
    expect(templates('Heure · postit · 16:30', 'Il est 16', 'h30!')).toEqual(['Il est {h}', 'h{mm}!']);
    expect(templates('Heure · bulle · 02:13', 'Déjà 02', 'h 13 ?!')).toEqual(['Déjà {hh}', 'h {mm} ?!']);
  });

  test('toutes les lignes d’une forme partagent l’emplacement de l’heure, que le titre donne', () => {
    expect(formsOf('Heure · postit · 16:30', lines('Il est 16', 'h30!', 'vite')).map((choice) => [choice.key, choice.form.value])).toEqual([
      ['0', '16:30'],
      ['1', '16:30'],
    ]);
  });

  test('une forme réécrite avec une autre heure dit cette heure', () => {
    const [heure, minutes] = formsOf('Heure · mots · 18:45', lines('Dix-neuf heures', 'moins le quart'));
    const written = [heure, minutes].map((choice) =>
      catalogueInstantLineText({ slot: 'ligne.1', up: false, part: null, text: '', form: choice?.form } as unknown as CatalogueInstantLine, { 'ligne.1': '21:30' }),
    );
    expect(written).toEqual(['Vingt et une heures', 'et demie']);
  });

  test('une heure en lettres dessinée sans « heures » le reçoit : « Minuit » saisi à 19:53 dit « Dix-neuf heures »', () => {
    const [heure] = formsOf('Heure · mots · 00:00', lines('Minuit', 'pile'));
    const write = (value: string) =>
      catalogueInstantLineText({ slot: 'ligne.1', up: false, part: null, text: '', form: heure?.form } as unknown as CatalogueInstantLine, { 'ligne.1': value });
    expect([write('19:53'), write('01:21'), write('12:00')]).toEqual(['Dix-neuf heures', 'Une heure', 'Midi']);
  });

  test('les chiffres d’un cadran ne sont pas une forme : il manque les minutes', () => {
    expect(formsOf('Heure · cadran · 12:00', lines('12', '3', '6', '9'))).toEqual([]);
    expect(formsOf('Heure · cadran · 03:05', lines('12', '3', '5', '9'))).toEqual([]);
  });

  test('sans heure dans le titre, rien ne se relit', () => {
    expect(formsOf('Heure · mots', lines('Sept heures', 'et quart'))).toEqual([]);
  });
});
