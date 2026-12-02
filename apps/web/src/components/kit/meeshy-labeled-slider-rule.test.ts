import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  labeledSliderInteraction,
  labeledSliderRule,
  type MeeshyLabeledSliderEffect,
} from './meeshy-labeled-slider-rule';

const ROOT = fileURLToPath(new URL('../../../../../', import.meta.url));
const vectors = JSON.parse(readFileSync(join(ROOT, 'docs', 'product', 'kit', 'K05-MeeshyLabeledSlider.vectors.json'), 'utf8')) as Vectors;

type Vectors = {
  readonly loi: readonly LawVector[];
  readonly interaction: readonly InteractionVector[];
};

type LawVector = {
  readonly nom: string;
  readonly range: readonly [number, number];
  readonly step?: number | null;
  readonly entree?: number;
  readonly fraction?: number;
  readonly valeur?: number;
  readonly haut?: boolean;
  readonly grossier?: boolean;
  readonly rtl?: boolean;
  readonly neutre?: number | null;
  readonly de?: number;
  readonly a?: number;
  readonly tic?: boolean;
  readonly emet?: boolean;
  readonly attendu?: number;
};

type InteractionVector = {
  readonly nom: string;
  readonly range: readonly [number, number];
  readonly step?: number | null;
  readonly neutre: number | null;
  readonly geste: 'drag' | 'release' | 'jump' | 'command';
  readonly commande?: string;
  readonly de?: number;
  readonly fraction?: number;
  readonly edition?: boolean;
  readonly haptique?: 'none';
  readonly actif?: boolean;
  readonly rtl?: boolean;
  readonly effets: readonly Record<string, number | boolean>[];
};

const rangeOf = ([min, max]: readonly [number, number]) => ({ min, max });

const ruleOf = (vector: { readonly range: readonly [number, number]; readonly step?: number | null }) =>
  labeledSliderRule({ ...rangeOf(vector.range), step: vector.step ?? undefined });

const toEffect = (raw: Record<string, number | boolean>): MeeshyLabeledSliderEffect => {
  if ('editing' in raw) return { type: 'editing', on: raw.editing === true };
  if ('value' in raw) return { type: 'value', value: Number(raw.value) };
  return { type: 'haptic' };
};

describe('la loi d’un curseur continu (vecteurs de la fiche K05)', () => {
  test.each(vectors.loi.filter((vector) => vector.nom.startsWith('snap-')))('$nom cale la valeur', (vector) => {
    expect(ruleOf(vector).snap(vector.entree ?? 0)).toBe(vector.attendu ?? Number.NaN);
  });

  test.each(vectors.loi.filter((vector) => vector.nom.startsWith('fraction-')))('$nom donne la fraction', (vector) => {
    expect(ruleOf(vector).fraction(vector.entree ?? 0, { rtl: vector.rtl ?? false })).toBe(vector.attendu ?? Number.NaN);
  });

  test.each(vectors.loi.filter((vector) => vector.nom.startsWith('valeur-fraction')))('$nom donne la valeur', (vector) => {
    expect(ruleOf(vector).valueAt(vector.fraction ?? 0, { rtl: vector.rtl ?? false })).toBe(vector.attendu ?? Number.NaN);
  });

  test.each(vectors.loi.filter((vector) => /^(fleche|balayage)/.test(vector.nom)))('$nom ajuste d’un pas', (vector) => {
    const up = vector.haut ?? false;
    expect(ruleOf(vector).adjusted(vector.valeur ?? 0, { up, coarse: vector.grossier ?? false })).toBe(vector.attendu ?? Number.NaN);
  });

  test.each(vectors.loi.filter((vector) => vector.tic !== undefined))('$nom signale le tic', (vector) => {
    const rule = ruleOf(vector);
    expect(rule.detentCrossed({ from: vector.de ?? 0, to: vector.a ?? 0, neutral: vector.neutre ?? null })).toBe(vector.tic ?? false);
  });

  test.each(vectors.loi.filter((vector) => vector.emet !== undefined))('$nom décide d’émettre', (vector) => {
    expect(ruleOf(vector).shouldEmit({ from: vector.de ?? 0, to: vector.a ?? 0 })).toBe(vector.emet ?? false);
  });
});

describe('l’interaction d’un curseur rend ses effets (vecteurs de la fiche K05)', () => {
  test.each(vectors.interaction)('$nom', (vector) => {
    const interaction = labeledSliderInteraction({
      rule: ruleOf(vector),
      neutral: vector.neutre,
      haptic: vector.haptique === 'none' ? 'none' : 'light',
      isEnabled: vector.actif ?? true,
    });
    const rtl = vector.rtl ?? false;
    const current = vector.de ?? 0;
    const editing = vector.edition ?? false;
    const effects = (() => {
      if (vector.geste === 'drag') return interaction.drag({ current, fraction: vector.fraction ?? 0, rtl, isEditing: editing });
      if (vector.geste === 'release') return interaction.release({ isEditing: editing });
      if (vector.geste === 'jump') return interaction.jump({ current, fraction: vector.fraction ?? 0, rtl });
      return interaction.perform({ command: vector.commande ?? 'arrowRight', current, rtl });
    })();
    expect(effects).toEqual(vector.effets.map(toEffect));
  });
});

describe('la remise au neutre et le nom de son action', () => {
  test('sans neutre, aucune action de remise n’existe', () => {
    const interaction = labeledSliderInteraction({ rule: labeledSliderRule({ min: 0, max: 10 }), neutral: null, haptic: 'light', isEnabled: true });
    expect(interaction.resetActionName('Réinitialiser')).toBeNull();
  });

  test('avec un neutre et un nom, l’action porte le nom', () => {
    const interaction = labeledSliderInteraction({ rule: labeledSliderRule({ min: -10, max: 10 }), neutral: 0, haptic: 'light', isEnabled: true });
    expect(interaction.resetActionName('Réinitialiser')).toBe('Réinitialiser');
  });
});
