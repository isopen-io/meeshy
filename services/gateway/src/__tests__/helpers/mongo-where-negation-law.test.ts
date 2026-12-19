/**
 * LA LOI DE LA NÉGATION, exercée pour elle-même (#23682).
 *
 * `matchesNegation` est le site UNIQUE de la polarité et de la règle de
 * PRÉSENCE : vingt-trois doubles du code de test de la passerelle l'appellent
 * avec leur propre évaluateur, parce que chacun couvre son propre sous-ensemble
 * d'opérateurs. Ces témoins gardent ce qui se partage, et rien d'autre.
 *
 * Ils sont posés sur un évaluateur MINIMAL écrit ici — pas sur
 * `matchesMongoWhere` — pour que la loi soit prouvée indépendamment de la table
 * d'opérateurs d'un appelant quelconque.
 *
 * @jest-environment node
 */

import { describe, it, expect } from '@jest/globals';
import { matchesNegation, negatedFieldsOf } from './mongo-where';

type Row = Record<string, unknown>;

/** Un évaluateur minimal : égalité, `has` sur une liste, et les combinateurs. */
const evaluate = (row: Row, where: Row): boolean =>
  Object.entries(where).every(([key, condition]) => {
    if (key === 'OR') return (condition as Row[]).some((branch) => evaluate(row, branch));
    if (key === 'AND') return (condition as Row[]).every((branch) => evaluate(row, branch));
    if (key === 'NOT') return matchesNegation(row, condition, evaluate);
    if (condition !== null && typeof condition === 'object') {
      const op = condition as Row;
      if ('has' in op) return Array.isArray(row[key]) && (row[key] as unknown[]).includes(op.has);
      return false;
    }
    return row[key] === condition;
  });

describe('matchesNegation — la loi de la négation (#23682)', () => {
  it('écarte la ligne dont la clé est ABSENTE, là où une négation logique l’appariait', () => {
    expect(matchesNegation({ id: 'a' }, { statut: 'lu' }, evaluate)).toBe(false);
    expect(!evaluate({ id: 'a' }, { statut: 'lu' })).toBe(true);
  });

  it('garde la ligne dont la clé est PRÉSENTE et dont la valeur diffère', () => {
    expect(matchesNegation({ statut: 'non-lu' }, { statut: 'lu' }, evaluate)).toBe(true);
  });

  it('écarte la ligne dont la clé est présente et dont la valeur APPARIE', () => {
    expect(matchesNegation({ statut: 'lu' }, { statut: 'lu' }, evaluate)).toBe(false);
  });

  it('une clé présente et NULLE n’est pas une clé absente — la négation la garde', () => {
    expect(matchesNegation({ statut: null }, { statut: 'lu' }, evaluate)).toBe(true);
  });

  it('sur une LISTE : absente ⇒ écartée, présente sans l’élément ⇒ gardée, présente avec ⇒ écartée', () => {
    expect(matchesNegation({ id: 'a' }, { etapes: { has: 3 } }, evaluate)).toBe(false);
    expect(matchesNegation({ etapes: [1, 2] }, { etapes: { has: 3 } }, evaluate)).toBe(true);
    expect(matchesNegation({ etapes: [3] }, { etapes: { has: 3 } }, evaluate)).toBe(false);
  });

  it('une liste PRÉSENTE et VIDE est gardée — c’est l’absence, pas le vide, que la négation écarte', () => {
    expect(matchesNegation({ etapes: [] }, { etapes: { has: 3 } }, evaluate)).toBe(true);
  });

  it('la forme TABLEAU vaut « aucune de ces clauses », et chacune exige SES clés', () => {
    expect(matchesNegation({ a: 1, b: 2 }, [{ a: 9 }, { b: 9 }], evaluate)).toBe(true);
    expect(matchesNegation({ a: 1, b: 2 }, [{ a: 9 }, { b: 2 }], evaluate)).toBe(false);
    expect(matchesNegation({ a: 1 }, [{ a: 9 }, { b: 9 }], evaluate)).toBe(false);
  });

  it('une clause à PLUSIEURS champs exige TOUS ses champs présents', () => {
    expect(matchesNegation({ a: 1 }, { a: 9, b: 9 }, evaluate)).toBe(false);
    expect(matchesNegation({ a: 1, b: 1 }, { a: 9, b: 9 }, evaluate)).toBe(true);
  });

  it('les combinateurs sont TRAVERSÉS pour relever les champs nommés', () => {
    expect(negatedFieldsOf({ OR: [{ a: 1 }, { b: 2 }] })).toEqual(['a', 'b']);
    expect(negatedFieldsOf({ AND: [{ a: 1 }, { NOT: { c: 3 } }] })).toEqual(['a', 'c']);
    expect(matchesNegation({ a: 1 }, { OR: [{ a: 9 }, { b: 9 }] }, evaluate)).toBe(false);
    expect(matchesNegation({ a: 1, b: 1 }, { OR: [{ a: 9 }, { b: 9 }] }, evaluate)).toBe(true);
  });
});
