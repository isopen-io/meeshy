import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';

import { gestureProblems, playGesture, type VerbosityStep } from './verbosity-gesture.mjs';

type Call = readonly [string, ...string[]];

const recordingPage = () => {
  const calls: Call[] = [];
  const locator = (selector: string) => ({
    first: () => ({
      click: async () => void calls.push(['click', selector]),
      fill: async (text: string) => void calls.push(['fill', selector, text]),
      waitFor: async () => void calls.push(['waitFor', selector]),
    }),
  });
  return { calls, page: { locator } };
};

const VIEWS_PATH = new URL('../../verbosity-views.json', import.meta.url);
type ListedView = { readonly name: string; readonly path: string; readonly scope?: string; readonly steps?: readonly VerbosityStep[]; readonly uncovered?: string };
const listedViews = (): readonly ListedView[] => (JSON.parse(readFileSync(VIEWS_PATH, 'utf8')) as { views: readonly ListedView[] }).views;

const BUDGETS_PATH = new URL('../../verbosity-budgets.json', import.meta.url);
type ListedBudgets = {
  readonly views: Readonly<Record<string, { readonly total: number; readonly firstScreen: number }>>;
  readonly uncovered?: Readonly<Record<string, string>>;
};
const listedBudgets = (): ListedBudgets => JSON.parse(readFileSync(BUDGETS_PATH, 'utf8')) as ListedBudgets;

describe('les gestes qui mènent à une vue sans adresse (#25825)', () => {
  test('un toucher, une saisie d’un seul tenant et une attente se jouent dans l’ordre, sur le premier élément désigné', async () => {
    const { calls, page } = recordingPage();
    await playGesture(page, [{ tap: '[data-search-global]' }, { type: '[data-global-search] input', text: 'lecture' }, { waitFor: '[data-search-community]' }]);
    expect(calls).toEqual([
      ['click', '[data-search-global]'],
      ['click', '[data-global-search] input'],
      ['fill', '[data-global-search] input', 'lecture'],
      ['waitFor', '[data-search-community]'],
    ]);
  });

  test('une vue sans geste ne joue rien', async () => {
    const { calls, page } = recordingPage();
    await playGesture(page, undefined);
    expect(calls).toEqual([]);
  });

  test('un geste inconnu, sans cible ou une frappe sans texte est refusé, avec le nom de la vue', () => {
    const problems = gestureProblems([
      { name: 'a', path: '/', steps: [{ swipe: 'x' } as unknown as VerbosityStep] },
      { name: 'b', path: '/', steps: [{ tap: '' }] },
      { name: 'c', path: '/', steps: [{ type: 'input' } as unknown as VerbosityStep] },
      { name: 'd', path: '/', scope: '' },
      { name: 'ok', path: '/', scope: '[data-x]', steps: [{ tap: 'button' }] },
    ]);
    expect(problems).toHaveLength(4);
    expect(problems.map((problem) => problem.split(' ')[0])).toEqual(['a', 'b', 'c', 'd']);
  });

  test('les vues listées ont des gestes bien formés', () => {
    expect(gestureProblems(listedViews())).toEqual([]);
  });

  test('la recherche globale est mesurée vide puis avec des résultats sur chacun de ses quatre onglets, ouverte d’un vrai geste depuis la liste', () => {
    const search = listedViews().filter((view) => view.name.startsWith('chats-global-search'));
    expect(search.map((view) => view.name).sort()).toEqual([
      'chats-global-search',
      'chats-global-search-communities',
      'chats-global-search-messages',
      'chats-global-search-people',
      'chats-global-search-posts',
    ]);
    for (const view of search) {
      expect(view.uncovered).toBeUndefined();
      expect(view.path).toBe('/chats');
      expect(view.scope).toBe('[data-global-search]');
      expect(view.steps?.[0]).toEqual({ tap: '[data-search-global]' });
    }
    const resultRow: Record<string, string> = {
      'chats-global-search-messages': '[data-search-message]',
      'chats-global-search-posts': '[data-search-post]',
      'chats-global-search-people': '[data-search-person]',
      'chats-global-search-communities': '[data-search-community]',
    };
    for (const [name, row] of Object.entries(resultRow)) {
      const steps = search.find((view) => view.name === name)?.steps ?? [];
      expect(steps.some((step) => 'type' in step)).toBe(true);
      expect(steps.at(-1)).toEqual({ waitFor: row });
    }
  });
});

describe('les fiches paramétrées de /links/** ont un identifiant de fixture désigné (#17614)', () => {
  const designated: readonly (readonly [string, string])[] = [
    ['links-share-link', '/links/share/mshy_equipe-deploiement_7f3a'],
    ['links-share-link-arrivals', '/links/share/mshy_equipe-deploiement_7f3a/arrivals'],
    ['links-tracking-token', '/links/tracking/rentree'],
    ['links-communities-community', '/links/communities/cm1'],
  ];

  for (const [name, path] of designated) {
    test(`${name} est capturée sur l’identifiant de fixture ${path}, sans « non couverte », avec un budget total et premier écran`, () => {
      const view = listedViews().find((candidate) => candidate.name === name);
      expect(view?.path).toBe(path);
      expect(view?.uncovered).toBeUndefined();

      const budgets = listedBudgets();
      const budget = budgets.views[name];
      expect(budget).toBeDefined();
      expect(Number.isInteger(budget?.total)).toBe(true);
      expect(Number.isInteger(budget?.firstScreen)).toBe(true);
      expect(budget?.total).toBeGreaterThan(0);
      expect(budget?.firstScreen).toBeGreaterThan(0);
      if (budget !== undefined) {
        expect(budget.firstScreen).toBeLessThanOrEqual(budget.total);
      }
      expect(budgets.uncovered?.[name]).toBeUndefined();
    });
  }

  test('aucune vue /links/** ne reste non couverte, ni dans la liste des vues ni dans les budgets', () => {
    expect(listedViews().filter((view) => view.name.startsWith('links-') && view.uncovered !== undefined).map((view) => view.name)).toEqual([]);
    expect(Object.keys(listedBudgets().uncovered ?? {}).filter((name) => name.startsWith('links-'))).toEqual([]);
  });
});
