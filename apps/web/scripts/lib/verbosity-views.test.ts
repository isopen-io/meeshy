import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';

/**
 * LES VUES PARAMÉTRÉES SE MESURENT (#17584) — une adresse encore paramétrée sortait du cliquet des mots visibles sans
 * que rien ne le dise. Chaque vue a donc une adresse de fixtures et un budget, ou une raison écrite, la même des deux côtés.
 */
type ListedView = { readonly name: string; readonly path: string; readonly uncovered?: string };
type Budget = { readonly total: number; readonly firstScreen: number };

const read = <T,>(file: string): T => JSON.parse(readFileSync(new URL(`../../${file}`, import.meta.url), 'utf8')) as T;
const { views } = read<{ readonly views: readonly ListedView[] }>('verbosity-views.json');
const budgets = read<{ readonly views: Readonly<Record<string, Budget>>; readonly uncovered: Readonly<Record<string, string>> }>('verbosity-budgets.json');

describe('les vues du cliquet des mots visibles', () => {
  test('une vue mesurée a une adresse concrète et un budget non vide', () => {
    const measured = views.filter((view) => view.uncovered === undefined);
    expect(measured.filter((view) => view.path.includes(':')).map((view) => view.name)).toEqual([]);
    expect(measured.filter((view) => (budgets.views[view.name]?.total ?? 0) <= 0).map((view) => view.name)).toEqual([]);
  });

  test('une vue non couverte porte la même raison dans les deux fichiers, et aucun budget', () => {
    const uncovered = views.filter((view) => view.uncovered !== undefined);
    expect(budgets.uncovered).toEqual(Object.fromEntries(uncovered.map((view) => [view.name, view.uncovered])) as Record<string, string>);
    expect(uncovered.filter((view) => view.name in budgets.views).map((view) => view.name)).toEqual([]);
  });

  test('ni doublon, ni budget sans vue', () => {
    const names = views.map((view) => view.name);
    expect(new Set(names).size).toBe(names.length);
    expect(Object.keys(budgets.views).filter((name) => !names.includes(name))).toEqual([]);
  });
});
