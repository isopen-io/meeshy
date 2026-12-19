import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  labeledSliderInteraction,
  labeledSliderKeyCommand,
  labeledSliderRule,
  type MeeshyLabeledSliderCommand,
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
  readonly commande?: MeeshyLabeledSliderCommand;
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
  for (const vector of vectors.loi.filter((item) => item.nom.startsWith('snap-'))) {
    test(`${vector.nom} cale la valeur`, () => {
      expect(ruleOf(vector).snap(vector.entree ?? 0)).toBe(vector.attendu ?? Number.NaN);
    });
  }

  for (const vector of vectors.loi.filter((item) => item.nom.startsWith('fraction-'))) {
    test(`${vector.nom} donne la fraction`, () => {
      expect(ruleOf(vector).fraction(vector.entree ?? 0, { rtl: vector.rtl ?? false })).toBe(vector.attendu ?? Number.NaN);
    });
  }

  for (const vector of vectors.loi.filter((item) => item.nom.startsWith('valeur-fraction'))) {
    test(`${vector.nom} donne la valeur`, () => {
      expect(ruleOf(vector).valueAt(vector.fraction ?? 0, { rtl: vector.rtl ?? false })).toBe(vector.attendu ?? Number.NaN);
    });
  }

  for (const vector of vectors.loi.filter((item) => /^(fleche|balayage)/.test(item.nom))) {
    test(`${vector.nom} ajuste d’un pas`, () => {
      expect(ruleOf(vector).adjusted(vector.valeur ?? 0, { up: vector.haut ?? false, coarse: vector.grossier ?? false })).toBe(vector.attendu ?? Number.NaN);
    });
  }

  for (const vector of vectors.loi.filter((item) => item.tic !== undefined)) {
    test(`${vector.nom} signale le tic`, () => {
      expect(ruleOf(vector).detentCrossed({ from: vector.de ?? 0, to: vector.a ?? 0, neutral: vector.neutre ?? null })).toBe(vector.tic ?? false);
    });
  }

  for (const vector of vectors.loi.filter((item) => item.emet !== undefined)) {
    test(`${vector.nom} décide d’émettre`, () => {
      expect(ruleOf(vector).shouldEmit({ from: vector.de ?? 0, to: vector.a ?? 0 })).toBe(vector.emet ?? false);
    });
  }
});

describe('l’interaction d’un curseur rend ses effets (vecteurs de la fiche K05)', () => {
  for (const vector of vectors.interaction) test(vector.nom, () => {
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

describe('le clavier : chaque touche a sa commande, les autres touches n’en ont pas', () => {
  const keys: readonly (readonly [string, MeeshyLabeledSliderCommand])[] = [
    ['ArrowLeft', 'arrowLeft'],
    ['ArrowRight', 'arrowRight'],
    ['PageUp', 'pageUp'],
    ['Delete', 'reset'],
  ];
  for (const [key, command] of keys) {
    test(`${key} donne ${command}`, () => {
      expect(labeledSliderKeyCommand(key)).toBe(command);
    });
  }

  test('une touche sans commande ne fait rien', () => {
    expect(labeledSliderKeyCommand('a')).toBeNull();
  });
});
