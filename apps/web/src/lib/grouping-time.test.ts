import { afterEach, expect, test } from 'bun:test';

import { time } from './grouping';

/**
 * L'HEURE D'UNE RANGÉE NE CONSTRUIT PAS UN FORMATEUR PAR APPEL (#22414).
 *
 * Profil du 2026-12-06 (Chromium, processeur ×4, `/c/c-deploiement`) : quand un
 * pair se met à écrire pendant qu'on écrit, le fil se re-rend en entier, et
 * `time()` y pesait presque tout le rendu de chaque rangée — 46,5 ms sur les
 * 48,7 ms de `FocalRow` — parce que `toLocaleTimeString(langue, options)`
 * construit un `Intl.DateTimeFormat` neuf à chaque appel.
 */
const RealDateTimeFormat = Intl.DateTimeFormat;
const realToLocaleTimeString = Date.prototype.toLocaleTimeString;
afterEach(() => {
  Intl.DateTimeFormat = RealDateTimeFormat;
  Date.prototype.toLocaleTimeString = realToLocaleTimeString;
});

/** Compte les DEUX portes par lesquelles un formateur d'heure se construit :
 * le constructeur, et `toLocaleTimeString` qui en construit un en interne. */
const countingFormat = (): { readonly built: () => number } => {
  let built = 0;
  const Counting = function (this: unknown, ...args: ConstructorParameters<typeof Intl.DateTimeFormat>) {
    built += 1;
    return new RealDateTimeFormat(...args);
  } as unknown as typeof Intl.DateTimeFormat;
  Object.assign(Counting, RealDateTimeFormat);
  Intl.DateTimeFormat = Counting;
  Date.prototype.toLocaleTimeString = function (this: Date, ...args: Parameters<Date['toLocaleTimeString']>) {
    built += 1;
    return realToLocaleTimeString.apply(this, args);
  };
  return { built: () => built };
};

test("time() rend l'heure et la minute dans la langue d'interface demandée", () => {
  const iso = '2026-12-06T09:05:00Z';
  for (const language of ['fr', 'en', 'ar', 'de']) {
    expect(time(iso, language)).toBe(new RealDateTimeFormat(language, { hour: '2-digit', minute: '2-digit' }).format(new Date(iso)));
    expect(time(iso, language)).toBe(new Date(iso).toLocaleTimeString(language, { hour: '2-digit', minute: '2-digit' }));
  }
});

test('cent heures dans la même langue ne construisent pas cent formateurs', () => {
  const witness = countingFormat();
  const before = witness.built();
  for (let minute = 0; minute < 100; minute += 1) time(new Date(Date.UTC(2026, 11, 6, 9, minute % 60)).toISOString(), 'it');
  expect(witness.built() - before).toBeLessThanOrEqual(1);
});

test('une autre langue a son propre formateur, et la première langue garde le sien', () => {
  const iso = '2026-12-06T21:40:00Z';
  const fr = time(iso, 'pt');
  const en = time(iso, 'es');
  expect(time(iso, 'pt')).toBe(fr);
  expect(time(iso, 'es')).toBe(en);
  expect(fr).toBe(new Date(iso).toLocaleTimeString('pt', { hour: '2-digit', minute: '2-digit' }));
});
