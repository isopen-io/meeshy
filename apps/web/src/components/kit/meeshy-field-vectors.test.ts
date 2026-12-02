import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import type { MeeshyGlassTone } from './meeshy-glass-recipe';
import {
  meeshyFieldCounterText,
  meeshyFieldCrossing,
  meeshyFieldInk,
  meeshyFieldLimit,
  meeshyFieldRecipe,
  meeshyFieldShows,
  type MeeshyFieldCounterPlacement,
  type MeeshyFieldInput,
} from './meeshy-field-recipe';

type InputRow = {
  readonly input: MeeshyFieldInput;
  readonly lines: readonly [number, number];
  readonly returnKey: 'search' | 'done' | 'newline';
  readonly autocorrects: boolean;
  readonly capitalization: 'none' | 'sentences';
  readonly offersClear: boolean;
  readonly padding: { readonly vertical: number; readonly horizontal: number };
  readonly valueBold: boolean;
  readonly captionSpacing: number;
};

type Vectors = {
  readonly tapTarget: { readonly web: number };
  readonly geometry: { readonly lineHeight: number; readonly paragraphMinimumHeight: number; readonly gap: number; readonly fadeMs: number };
  readonly opacity: { readonly fill: number; readonly muted: number; readonly hairlineEmphasis: number; readonly disabled: number };
  readonly inputs: readonly InputRow[];
  readonly ink: readonly { readonly tone: MeeshyGlassTone | null; readonly ink: string }[];
  readonly prompt: readonly { readonly text: string; readonly caption: string | null; readonly shows: boolean }[];
  readonly clear: readonly { readonly input: MeeshyFieldInput; readonly text: string; readonly busy: boolean; readonly enabled: boolean; readonly shows: boolean }[];
  readonly counter: readonly { readonly limit: number | null; readonly text: string; readonly placement: MeeshyFieldCounterPlacement; readonly shows: boolean }[];
  readonly count: readonly { readonly text: string; readonly count: number }[];
  readonly truncate: readonly { readonly text: string; readonly limit: number; readonly result: string; readonly count: number }[];
  readonly near: readonly { readonly count: number; readonly limit: number; readonly near: boolean }[];
  readonly crossing: readonly { readonly from: number; readonly to: number; readonly limit: number; readonly crossing: 'near' | 'reached' | null }[];
  readonly counterText: readonly { readonly count: number; readonly limit: number; readonly locale: string; readonly text: string }[];
};

const vectors = JSON.parse(
  readFileSync(fileURLToPath(new URL('../../../../../docs/product/kit/K08-MeeshyField.vectors.json', import.meta.url)), 'utf8'),
) as Vectors;

const RETURN_KEY: Readonly<Record<InputRow['returnKey'], string>> = { search: 'search', done: 'done', newline: 'enter' };

const recipeOf = (input: MeeshyFieldInput, hasCaption = true) =>
  meeshyFieldRecipe({ input, hasCaption, tone: undefined, isEnabled: true, increasedContrast: false });

describe('MeeshyField, parité par les vecteurs', () => {
  test('chaque saisie : lignes, Retour, correction, majuscule, croix, marges, graisse, écart de légende', () => {
    vectors.inputs.forEach((row) => {
      const recipe = recipeOf(row.input);
      expect({
        input: row.input,
        lines: recipe.lines,
        enterKeyHint: recipe.enterKeyHint,
        autocorrect: recipe.autocorrect,
        autoCapitalize: recipe.autoCapitalize,
        offersClear: recipe.offersClear,
        paddingBlock: recipe.paddingBlock,
        paddingInline: recipe.paddingInline,
        bold: recipe.valueWeight === 700,
        captionGap: recipe.captionGap,
      }).toEqual({
        input: row.input,
        lines: row.lines,
        enterKeyHint: RETURN_KEY[row.returnKey],
        autocorrect: row.autocorrects,
        autoCapitalize: row.capitalization,
        offersClear: row.offersClear,
        paddingBlock: row.padding.vertical,
        paddingInline: row.padding.horizontal,
        bold: row.valueBold,
        captionGap: row.captionSpacing,
      });
    });
  });

  test('sans légende, aucun écart de légende', () => {
    expect(recipeOf('paragraph', false).captionGap).toBe(0);
  });

  test('géométrie et opacités de la recette', () => {
    const recipe = recipeOf('token');
    expect(recipe.minBlockSize).toBe(Math.max(vectors.geometry.lineHeight, vectors.tapTarget.web));
    expect(recipeOf('paragraph').minBlockSize).toBe(vectors.geometry.paragraphMinimumHeight);
    expect(recipe.gap).toBe(vectors.geometry.gap);
    expect(recipe.fadeMs).toBe(vectors.geometry.fadeMs);
    expect(recipe.fillOpacity).toBe(vectors.opacity.fill);
    expect(recipe.mutedOpacity).toBe(vectors.opacity.muted);
    expect(meeshyFieldRecipe({ input: 'token', hasCaption: false, tone: undefined, isEnabled: false, increasedContrast: true })).toMatchObject({
      contentOpacity: vectors.opacity.disabled,
      hairlineOpacity: vectors.opacity.hairlineEmphasis,
    });
  });

  test('l’encre par ton, avec les noms d’iOS', () => {
    vectors.ink.forEach((row) => expect(meeshyFieldInk(row.tone ?? undefined)).toBe(row.ink as ReturnType<typeof meeshyFieldInk>));
  });

  test('invite, croix et compteur en ligne', () => {
    vectors.prompt.forEach((row) => expect(meeshyFieldShows.prompt({ text: row.text, caption: row.caption ?? undefined })).toBe(row.shows));
    vectors.clear.forEach((row) =>
      expect(meeshyFieldShows.clear({ input: row.input, text: row.text, isBusy: row.busy, isEnabled: row.enabled })).toBe(row.shows),
    );
    vectors.counter.forEach((row) =>
      expect(meeshyFieldShows.inlineCounter({ limit: row.limit ?? undefined, text: row.text, placement: row.placement })).toBe(row.shows),
    );
  });

  test('compte, troncature, seuil et franchissements', () => {
    vectors.count.forEach((row) => expect(meeshyFieldLimit.count(row.text)).toBe(row.count));
    vectors.truncate.forEach((row) => {
      const result = meeshyFieldLimit.truncate(row.text, row.limit);
      expect(result).toBe(row.result);
      expect(meeshyFieldLimit.count(result)).toBe(row.count);
    });
    vectors.near.forEach((row) => expect(meeshyFieldLimit.isNear({ count: row.count, limit: row.limit })).toBe(row.near));
    vectors.crossing.forEach((row) => expect(meeshyFieldCrossing({ from: row.from, to: row.to, limit: row.limit })).toBe(row.crossing));
  });

  test('le texte du compteur', () => {
    vectors.counterText.forEach((row) => expect(meeshyFieldCounterText({ count: row.count, limit: row.limit, locale: row.locale })).toBe(row.text));
  });
});
