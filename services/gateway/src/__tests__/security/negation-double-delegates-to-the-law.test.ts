/**
 * UN DOUBLE QUI ÉVALUE `NOT` DÉLÈGUE À LA LOI PARTAGÉE (#23682).
 *
 * Sur MongoDB, une négation n'apparie JAMAIS un document dont la clé est
 * ABSENTE — `NOT`, `not`, `notIn`, sur un scalaire comme sur une liste (mesuré
 * contre `mongo:8` avec le vrai client Prisma, #8309). Un double qui écrit
 * `!matches(row, clause)` dit l'INVERSE : la clause est fausse sur la ligne sans
 * la clé, donc la négation est vraie, donc la ligne apparie.
 *
 * > **Un double qui se trompe dans le sens PERMISSIF ne rougit jamais, et son
 * > erreur a exactement la forme d'une absence de défaut.**
 *
 * C'est ce qui a tenu invisible la perte PERMANENTE d'une récompense de saison
 * (#23627) : la garde des négations certifiait le site sur la foi d'un
 * `@default([])`, et le double du jeu attestait ses témoins. Deux absolutions
 * indépendantes sur le même site, dont aucune ne savait que l'autre existait.
 * Relevé à cette occasion : **vingt-trois** doubles du code de test de la
 * passerelle réécrivaient la polarité, TOUS dans le sens permissif.
 *
 * La loi est `matchesNegation` (`__tests__/helpers/mongo-where.ts`), et elle
 * prend l'évaluateur de son appelant : ce qui se partage est la POLARITÉ et la
 * règle de PRÉSENCE, jamais la table des opérateurs, que chaque double a en
 * propre. Un site conforme s'écrit donc
 * `if (key === 'NOT') return matchesNegation(row, condition, matches);`.
 *
 * Ce cliquet PRESCRIT la délégation au lieu d'interdire la forme fautive, et
 * c'est assumé : reconnaître une garde de présence écrite à la main serait
 * indécidable, et deviner fabriquerait des verdicts (même arbitrage que le
 * cliquet des doubles de limiteur, #22029). Les exceptions portent leur raison.
 *
 * @jest-environment node
 */

import { describe, it, expect } from '@jest/globals';
import { readFileSync } from 'fs';
import { join, relative } from 'path';
import { walk } from '../helpers/file-size-sweep';

const SRC_DIR = join(__dirname, '../..');
const LAW = '__tests__/helpers/mongo-where.ts';

/**
 * LES SITES QUI CITENT `'NOT'` SANS ÉVALUER DE NÉGATION.
 *
 * Un site n'y entre que si la raison dit **ce qu'il fait de la clé à la place**.
 * « Ce n'est pas un évaluateur » ne suffit pas : c'est la phrase qu'on écrit
 * quand on n'a pas regardé.
 */
const SANS_POLARITE: Readonly<Record<string, string>> = {
  'socketio/__tests__/conversation-audience-living-participation.ts':
    "Ce n'est pas un évaluateur de lignes : c'est un analyseur de SOURCE (`topLevelPairs`, `braceBlocks`) qui relève les paires d'une clause ÉCRITE, pour le cliquet des audiences. Son `continue` saute la sous-clause négative parce qu'une forme négative ne SÉLECTIONNE personne (doctrine du cliquet des audiences) — il n'y a aucune ligne, donc aucune clé à exiger, donc aucune polarité à tenir.",
  '__tests__/helpers/mongo-where.ts': 'Le site de la loi elle-même.',
};

const withoutComments = (source: string): string =>
  source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');

const testSources = () =>
  walk(SRC_DIR, (file) => file.endsWith('.ts'))
    .filter((file) => file.includes('__tests__') || file.endsWith('.test.ts'))
    .map((file) => ({ file: relative(SRC_DIR, file), source: withoutComments(readFileSync(file, 'utf8')) }));

/**
 * Les lignes qui comparent une clé de `where` à `'NOT'`. Une comparaison posée
 * dans une DISJONCTION avec `'AND'` et `'OR'` est écartée : c'est la forme de
 * TRAVERSÉE d'un combinateur (relever des champs, projeter une clause), qui ne
 * décide d'aucune polarité.
 */
const negationKeySites = (): readonly string[] =>
  testSources()
    .filter(({ source }) =>
      source
        .split('\n')
        .some((line) => /===\s*'NOT'/.test(line) && !(line.includes("'AND'") && line.includes("'OR'")))
    )
    .map(({ file }) => file);

describe('un double qui évalue `NOT` délègue à la loi partagée (#23682)', () => {
  it('le balayage voit bien des sites — sinon une mesure vide passerait au vert', () => {
    expect(negationKeySites().length).toBeGreaterThan(20);
  });

  it('la loi a UN SEUL site de définition', () => {
    // Composé à l'exécution : écrit en clair, ce motif apparaîtrait dans la
    // source de CE fichier, qui se nommerait lui-même comme une définition.
    const declaration = new RegExp(['export', 'function', 'matchesNegation\\b'].join(' '));
    const definitions = testSources()
      .filter(({ source }) => declaration.test(source))
      .map(({ file }) => file);
    expect(definitions).toEqual([LAW]);
  });

  it('chaque site qui évalue une négation appelle `matchesNegation`, ou dit pourquoi il n’en évalue pas', () => {
    const sources = new Map(testSources().map(({ file, source }) => [file, source]));
    const offenders = negationKeySites().filter(
      (file) => !(sources.get(file) ?? '').includes('matchesNegation') && !(file in SANS_POLARITE)
    );
    expect(offenders).toEqual([]);
  });

  it('chaque exception existe encore — une entrée sans site est une dette soldée à retirer', () => {
    const live = new Set(negationKeySites());
    expect(Object.keys(SANS_POLARITE).filter((file) => !live.has(file))).toEqual([]);
  });
});
