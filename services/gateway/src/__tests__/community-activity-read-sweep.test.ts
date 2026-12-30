/**
 * #21110 — aucun filtre sur une communauté ou un membre n'écrit `isActive` À LA MAIN.
 *
 * Cent douze lectures recopiaient `isActive: true`. Elles passeront sur la date (`leftAt` / `deletedAt`) quand la
 * migration de cohérence (#21108) sera jouée ; d'ici là, elles se spreadent toutes depuis
 * `services/community-activity-reads.ts`, pour que la bascule soit le changement d'un seul fichier.
 *
 * Le balayage lit l'AST. Il part de deux endroits : l'argument d'un appel Prisma sur l'un des deux délégués, et la
 * variable passée en `where`. Il suit les relations (`members`, `community`…) et s'arrête aux autres modèles :
 * `Participant`, `User` et `Conversation` gardent leur `isActive`. Un `select` ne décide de rien : il est libre.
 *
 * Limites : un `where` composé par une fonction d'un autre fichier, ou posé par affectation (`where.isActive = …`)
 * n'est pas vu.
 *
 * @jest-environment node
 */

import { describe, it, expect } from '@jest/globals';
import { readFileSync, readdirSync, statSync } from 'fs';
import { join, relative } from 'path';
import * as ts from 'typescript';
import * as law from '../services/community-activity-reads';

const SRC_ROOT = join(__dirname, '..');
const LAW_FILE = 'services/community-activity-reads.ts';
const LAW_NAMES = new Set(Object.keys(law));

const FILTERING_METHODS = new Set([
  'findMany', 'findFirst', 'findFirstOrThrow', 'findUnique', 'findUniqueOrThrow', 'count', 'aggregate', 'groupBy', 'aggregateRaw', 'findRaw',
  'update', 'updateMany', 'upsert', 'delete', 'deleteMany',
]);
const DELEGATES = new Set(['community', 'communityMember']);
const RELATIONS = new Set(['members', 'communityMemberships', 'community', 'createdCommunities']);
const FILTER_KEYS = new Set(['where', 'orderBy', '$match', 'filter']);
/** Ce qui garde le modèle courant ; toute autre clé objet est une autre relation, dont l'état n'est pas le nôtre. */
const TRANSPARENT_KEYS = new Set(['AND', 'OR', 'NOT', 'some', 'every', 'none', 'is', 'isNot', 'include', 'select', '_count', 'pipeline']);

type Finding = { readonly file: string; readonly line: number; readonly why: 'à la main' | 'OR écrasé' };

const nameOf = (node: ts.ObjectLiteralElementLike): string | undefined =>
  node.name && (ts.isIdentifier(node.name) || ts.isStringLiteral(node.name)) ? node.name.text : undefined;

const isLawSpread = (node: ts.ObjectLiteralElementLike): boolean => {
  if (!ts.isSpreadAssignment(node)) return false;
  const target = ts.isCallExpression(node.expression) ? node.expression.expression : node.expression;
  return ts.isIdentifier(target) && LAW_NAMES.has(target.text);
};

const scanSource = (file: string, text: string): { readonly filters: number; readonly findings: readonly Finding[] } => {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const findings = new Map<number, Finding>();
  let filters = 0;
  const report = (at: ts.Node, why: Finding['why']): void => {
    findings.set(at.getStart(), { file, why, line: source.getLineAndCharacterOfPosition(at.getStart()).line + 1 });
  };

  const inspect = (node: ts.Node, state: { readonly ours: boolean; readonly filtering: boolean }): void => {
    if (ts.isObjectLiteralExpression(node) && node.properties.some(isLawSpread) && node.properties.some((p) => nameOf(p) === 'OR')) {
      report(node, 'OR écrasé');
    }
    if (ts.isPropertyAssignment(node) || ts.isShorthandPropertyAssignment(node)) {
      const key = nameOf(node) ?? '';
      if (key === 'isActive') {
        if (state.ours && state.filtering) report(node, 'à la main');
        return;
      }
      if (!ts.isPropertyAssignment(node)) return;
      if (RELATIONS.has(key)) return inspect(node.initializer, { ...state, ours: true });
      if (FILTER_KEYS.has(key)) return inspect(node.initializer, { ...state, filtering: true });
      return inspect(node.initializer, { ...state, ours: state.ours && TRANSPARENT_KEYS.has(key) });
    }
    ts.forEachChild(node, (child) => inspect(child, state));
  };

  /** La variable de ce nom que l'appel VOIT : la plus proche en remontant les blocs, jamais l'homonyme d'une autre route. */
  const literalNamed = (name: string, from: ts.Node): readonly ts.Expression[] => {
    if (ts.isBlock(from) || ts.isSourceFile(from)) {
      const found = from.statements
        .filter(ts.isVariableStatement)
        .flatMap((statement) => [...statement.declarationList.declarations])
        .find((declared) => ts.isIdentifier(declared.name) && declared.name.text === name);
      if (found) return found.initializer ? [found.initializer] : [];
    }
    return from.parent ? literalNamed(name, from.parent) : [];
  };

  const composedOutside = (argument: ts.Expression): readonly ts.Expression[] => {
    if (!ts.isObjectLiteralExpression(argument)) return [];
    return argument.properties.flatMap((p) => {
      if (nameOf(p) !== 'where') return [];
      if (ts.isShorthandPropertyAssignment(p)) return literalNamed('where', argument);
      if (!ts.isPropertyAssignment(p)) return [];
      const value = ts.isCallExpression(p.initializer) ? p.initializer.expression : p.initializer;
      return ts.isIdentifier(value) ? literalNamed(value.text, argument) : [];
    });
  };

  const visit = (node: ts.Node): void => {
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      FILTERING_METHODS.has(node.expression.name.text) &&
      ts.isPropertyAccessExpression(node.expression.expression) &&
      node.arguments[0]
    ) {
      const ours = DELEGATES.has(node.expression.expression.name.text);
      if (ours) filters += 1;
      inspect(node.arguments[0], { ours, filtering: false });
      if (ours) composedOutside(node.arguments[0]).forEach((where) => inspect(where, { ours, filtering: true }));
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return { filters, findings: [...findings.values()] };
};

function productionFiles(dir: string): readonly string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === '__tests__' ? [] : productionFiles(path);
    return name.endsWith('.ts') && !name.endsWith('.test.ts') && !name.endsWith('.d.ts') ? [path] : [];
  });
}

const scanned = productionFiles(SRC_ROOT)
  .map((path) => relative(SRC_ROOT, path).split('\\').join('/'))
  .filter((file) => file !== LAW_FILE)
  .map((file) => scanSource(file, readFileSync(join(SRC_ROOT, file), 'utf8')));

const reasonsOf = (text: string): readonly string[] => scanSource('forgé.ts', text).findings.map(({ why }) => why);

describe('« actif » ne s’écrit que par sa source unique dans un filtre de communauté (#21110)', () => {
  it.each([
    ['un where', `prisma.communityMember.findMany({ where: { userId, isActive: true } });`],
    ['un where sous AND', `fastify.prisma.community.findMany({ where: { AND: [{ isActive: true }] } });`],
    ['une relation filtrée', `tx.community.findFirst({ where: { members: { some: { isActive: false } } } });`],
    ['une relation chargée depuis un autre modèle', `prisma.conversation.findMany({ include: { community: { include: { members: { where: { isActive: true } } } } } });`],
    ['un effectif', `prisma.community.findMany({ select: { _count: { select: { members: { where: { isActive: true } } } } } });`],
    ['un tri', `prisma.communityMember.findFirst({ where: { userId }, orderBy: [{ isActive: 'desc' }] });`],
    ['un groupBy', `prisma.communityMember.groupBy({ by: ['communityId'], where: { isActive: true } });`],
    ['une écriture filtrée', `prisma.communityMember.updateMany({ where: { id, isActive: false }, data });`],
    ['un $match brut', `prisma.communityMember.aggregateRaw({ pipeline: [{ $match: { isActive: true } }] });`],
    ['un where composé avant l’appel', `const clause = { isPrivate: false, isActive: true }; prisma.community.count({ where: clause });`],
    ['un where rendu par une fonction locale', `const since = (d) => ({ communityId, isActive: true }); prisma.communityMember.count({ where: since(7) });`],
  ])('refuse %s', (_label, text) => {
    expect(reasonsOf(text)).toEqual(['à la main']);
  });

  it('refuse un filtre de la loi posé à côté d’un OR : la bascule sur la date écraserait l’un des deux', () => {
    expect(reasonsOf(`prisma.community.findMany({ where: { ...openCommunities, OR: [{ name }] } });`)).toEqual(['OR écrasé']);
    expect(reasonsOf(`prisma.community.findMany({ where: { AND: [openCommunities], OR: [{ name }] } });`)).toEqual([]);
  });

  it.each([
    ['les autres modèles', `prisma.participant.findMany({ where: { isActive: true } }); prisma.conversation.findMany({ where: { isActive: true } });`],
    ['les salons d’une communauté', `prisma.community.findMany({ select: { _count: { select: { Conversation: { where: { isActive: true } } } } } });`],
    ['le compte d’un membre', `prisma.communityMember.findMany({ where: { user: { isActive: true } } });`],
    ['un champ servi', `prisma.community.findUnique({ where: { id }, select: { isActive: true, deletedAt: true } });`],
    ['l’homonyme d’une autre route', `function a() { const w = { userId }; prisma.communityMember.count({ where: w }); } function b() { const w = { isActive: true }; prisma.participant.count({ where: w }); }`],
    ['la loi', `prisma.communityMember.findMany({ where: { userId, ...activeMembers, community: openCommunities } });`],
  ])('laisse passer %s', (_label, text) => {
    expect(reasonsOf(text)).toEqual([]);
  });

  it('voit bien la production : un balayage vide resterait vert', () => {
    expect(scanned.reduce((sum, { filters }) => sum + filters, 0)).toBeGreaterThan(80);
  });

  it('aucun filtre de production n’écrit isActive à la main', () => {
    expect(scanned.flatMap(({ findings }) => findings)).toEqual([]);
  });
});
