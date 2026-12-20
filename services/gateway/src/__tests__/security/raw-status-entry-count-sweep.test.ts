/**
 * Aucune lecture ne demande à la base le COMPTE BRUT des entrées d'accusés
 * (`_count.statusEntries`) — audit du lot #25212, #25121.
 *
 * Ce compte ne passe par aucune porte des traces : il dit à l'auteur qu'un pair
 * en mode fantôme a reçu son message, et il arrive à un lecteur fantôme qui ne
 * doit recevoir aucun compteur. Le fil de réponses le servait tel quel (son
 * schéma est ouvert) ; la liste des messages le chargeait et ne le taisait que
 * par l'omission de son schéma. Aucun client ne le lit : le retrait se fait à
 * la source, sur la requête.
 *
 * Deux contournements sont fermés avec lui (contre-audit du lot) : `_count:
 * true`, qui compte TOUTES les relations d'une ligne, `statusEntries` comprise,
 * et un compte demandé directement à la table des entrées. Le seul `_count:
 * true` admis est déclaré avec sa raison.
 *
 * Limite écrite : une sélection composée par ÉTALEMENT d'une constante
 * (`...UNE_CONSTANTE`) n'est pas résolue. Le balayage lit ce qui est écrit dans
 * le littéral, imbrications comprises.
 *
 * @jest-environment node
 */
import { describe, it, expect } from '@jest/globals';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const SRC = join(__dirname, '..', '..');

const sourceFiles = (dir: string): ReadonlyArray<string> =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === '__tests__' || name === 'node_modules' ? [] : sourceFiles(path);
    return name.endsWith('.ts') && !name.endsWith('.test.ts') && !name.endsWith('.d.ts') ? [path] : [];
  });

const COUNT_SELECT_OPENING = /_count\s*:\s*\{\s*select\s*:\s*\{/g;

const balancedBody = (source: string, from: number): string => {
  const closing = [...source.slice(from)].reduce<{ readonly depth: number; readonly end: number | null }>(
    (state, char, offset) => {
      if (state.end !== null) return state;
      if (char === '{') return { depth: state.depth + 1, end: null };
      if (char !== '}') return state;
      return state.depth === 0 ? { depth: 0, end: offset } : { depth: state.depth - 1, end: null };
    },
    { depth: 0, end: null },
  ).end;
  return source.slice(from, closing === null ? source.length : from + closing);
};

const countSelectsOf = (source: string): ReadonlyArray<string> =>
  [...source.matchAll(COUNT_SELECT_OPENING)].map((match) => balancedBody(source, (match.index ?? 0) + match[0].length));

const sweep = () =>
  sourceFiles(SRC).flatMap((path) =>
    countSelectsOf(readFileSync(path, 'utf8')).map((fields) => ({ file: relative(SRC, path), fields })),
  );

const asksForStatusEntries = (fields: string): boolean => /\bstatusEntries\b/.test(fields);

const WHOLE_COUNT = /_count\s*:\s*true\b/;
const RAW_ENTRY_COUNT = /\bmessageStatusEntry\s*\.\s*(count|groupBy|aggregate)\b/;
const WHOLE_COUNTS_DECLARED: Readonly<Record<string, string>> = {
  'routes/admin/broadcasts.ts': 'un `groupBy` sur `user` : il compte des lignes, aucune relation',
};

const filesMatching = (pattern: RegExp): ReadonlyArray<string> =>
  sourceFiles(SRC)
    .filter((path) => pattern.test(readFileSync(path, 'utf8')))
    .map((path) => relative(SRC, path))
    .sort();

describe('aucun compte brut des entrées d’accusés (#25121)', () => {
  it('le balayage lit bien les sélections de compte du dépôt', () => {
    const found = sweep();
    expect(found.length).toBeGreaterThanOrEqual(10);
    expect(found.some((entry) => /\breactions\b/.test(entry.fields))).toBe(true);
  });

  it('le discriminant voit la forme fautive, à plat', () => {
    const selects = countSelectsOf('_count: {\n  select: {\n    reactions: true,\n    statusEntries: true\n  }\n}');
    expect(selects.map(asksForStatusEntries)).toEqual([true]);
  });

  it('le discriminant voit la forme fautive derrière une sélection imbriquée', () => {
    const selects = countSelectsOf('_count: { select: { attachments: { where: { isVisual: true } }, statusEntries: true } }');
    expect(selects.map(asksForStatusEntries)).toEqual([true]);
  });

  it('le discriminant ne lit pas au-delà de la sélection de compte', () => {
    const selects = countSelectsOf('_count: { select: { reactions: true } }, statusEntries: { select: { id: true } }');
    expect(selects.map(asksForStatusEntries)).toEqual([false]);
  });

  it('aucune sélection ne demande `statusEntries`', () => {
    expect(sweep().filter((entry) => asksForStatusEntries(entry.fields)).map((entry) => entry.file)).toEqual([]);
  });

  it('le discriminant voit le compte de toutes les relations et le compte direct de la table', () => {
    expect(WHOLE_COUNT.test('select: { id: true, _count: true }')).toBe(true);
    expect(WHOLE_COUNT.test('_count: { select: { reactions: true } }')).toBe(false);
    expect(RAW_ENTRY_COUNT.test('prisma.messageStatusEntry.count({ where })')).toBe(true);
    expect(RAW_ENTRY_COUNT.test('prisma.messageStatusEntry.findMany({ where })')).toBe(false);
  });

  it('aucun `_count: true` hors de ceux déclarés avec leur raison', () => {
    expect(filesMatching(WHOLE_COUNT)).toEqual(Object.keys(WHOLE_COUNTS_DECLARED).sort());
  });

  it('aucun compte demandé directement à la table des entrées d’accusés', () => {
    expect(filesMatching(RAW_ENTRY_COUNT)).toEqual([]);
  });
});
