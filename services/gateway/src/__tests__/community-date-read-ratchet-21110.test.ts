/**
 * #21110 — cliquet de LECTURE : aucun `where` / `select` / `orderBy` / `$match`
 * des délégués `community` / `communityMember` ne décide plus sur `isActive`.
 * L'actif se lit par la date absente ou nulle (`unsetOrNull` en Prisma,
 * `{ champ: null }` en Mongo brut), l'inactif par une date posée.
 *
 * Le balayage lit l'AST (comme le cliquet d'écriture #21104, dont il garde le
 * refus d'écriture à la main via `community-activity-pair-write-sweep.test.ts`)
 * : il suit les relations (`members` / `communityMemberships` ⇒
 * `communityMember`, `community` / `createdCommunities` ⇒ `community`) et
 * s'arrête aux autres modèles — `Participant`, `User`, `Conversation` gardent
 * leur `isActive`, hors périmètre.
 *
 * @jest-environment node
 */

import { describe, it, expect } from '@jest/globals';
import { readFileSync, readdirSync, statSync } from 'fs';
import { join, relative } from 'path';
import * as ts from 'typescript';

const SRC_ROOT = join(__dirname, '..');

const READ_METHODS = new Set(['findMany', 'findFirst', 'findUnique', 'count', 'aggregate', 'aggregateRaw', 'findRaw']);
const TARGET_MODELS = new Set(['community', 'communityMember']);
const RELATION_MODEL: Readonly<Record<string, string>> = {
  members: 'communityMember',
  communityMemberships: 'communityMember',
  community: 'community',
  createdCommunities: 'community',
};
const DECIDING_KEYS = new Set(['where', 'select', 'orderBy', '$match']);
const STRUCTURAL_KEYS = new Set(['AND', 'OR', 'NOT', 'include', '_count', 'pipeline']);

type Finding = { readonly file: string; readonly model: string; readonly line: number };

const propertyName = (node: ts.ObjectLiteralElementLike): string | undefined =>
  node.name && (ts.isIdentifier(node.name) || ts.isStringLiteral(node.name)) ? node.name.text : undefined;

/**
 * Cherche `isActive` dans une expression sous le modèle courant. Une propriété
 * de relation rebascule le modèle ; une clé `where` / `select` / `orderBy` /
 * `$match` sur un modèle visé rend toute `isActive` de son sous-arbre fautive.
 */
const inspect = (node: ts.Node, model: string | null, file: string, source: ts.SourceFile, findings: Finding[]): void => {
  if (ts.isPropertyAssignment(node) || ts.isShorthandPropertyAssignment(node)) {
    const key = propertyName(node);
    if (key === 'isActive' && model !== null && TARGET_MODELS.has(model)) {
      findings.push({ file, model, line: source.getLineAndCharacterOfPosition(node.getStart()).line + 1 });
      return;
    }
    if (key !== undefined && key in RELATION_MODEL) {
      if (ts.isPropertyAssignment(node)) inspect(node.initializer, RELATION_MODEL[key], file, source, findings);
      return;
    }
    // Hors des clés décisives d'un modèle visé, on ne descend que pour suivre
    // les relations ; les autres sous-arbres (user, Conversation, …) sont libres.
    if (key !== undefined && DECIDING_KEYS.has(key) && model !== null && TARGET_MODELS.has(model)) {
      if (ts.isPropertyAssignment(node)) inspect(node.initializer, model, file, source, findings);
      return;
    }
    if (key !== undefined && DECIDING_KEYS.has(key)) {
      if (ts.isPropertyAssignment(node)) inspect(node.initializer, null, file, source, findings);
      return;
    }
    // `some` / `every` / `none` sous un `where` visé : le modèle ne change pas.
    if (key !== undefined && (key === 'some' || key === 'every' || key === 'none') && model !== null && TARGET_MODELS.has(model)) {
      if (ts.isPropertyAssignment(node)) inspect(node.initializer, model, file, source, findings);
      return;
    }
    // Clés structurelles : le modèle se transmet. Toute autre propriété objet
    // (`user`, `Conversation`, `creator`, …) est une autre relation : le
    // modèle visé s'y perd, et son `isActive` n'est pas le nôtre.
    if (key !== undefined && STRUCTURAL_KEYS.has(key) && ts.isPropertyAssignment(node)) {
      inspect(node.initializer, model, file, source, findings);
      return;
    }
    if (ts.isPropertyAssignment(node) && (ts.isObjectLiteralExpression(node.initializer) || ts.isArrayLiteralExpression(node.initializer))) {
      inspect(node.initializer, null, file, source, findings);
      return;
    }
    if (ts.isPropertyAssignment(node)) inspect(node.initializer, model, file, source, findings);
    return;
  }
  ts.forEachChild(node, (child) => inspect(child, model, file, source, findings));
};

const delegateModel = (call: ts.CallExpression): string | null => {
  const expression = call.expression;
  if (!ts.isPropertyAccessExpression(expression) || !READ_METHODS.has(expression.name.text)) return null;
  const delegate = expression.expression;
  if (!ts.isPropertyAccessExpression(delegate) || !TARGET_MODELS.has(delegate.name.text)) return null;
  return delegate.name.text;
};

const scanSource = (file: string, text: string): { readonly findings: readonly Finding[] } => {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const findings: Finding[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node)) {
      const model = delegateModel(node);
      const argument = node.arguments[0];
      if (model !== null && argument) inspect(argument, model, file, source, findings);
      // Un `whereClause` construit hors de l'appel puis passé au délégué,
      // sous la clé `where` de l'argument ou directement.
      const whereValue =
        argument && ts.isObjectLiteralExpression(argument)
          ? argument.properties.find(
              (p): p is ts.PropertyAssignment =>
                ts.isPropertyAssignment(p) && propertyName(p) === 'where',
            )?.initializer
          : argument;
      if (model !== null && whereValue && ts.isIdentifier(whereValue)) {
        const variable = findVariable(source, whereValue.text);
        if (variable && ts.isObjectLiteralExpression(variable.initializer)) {
          inspect(variable.initializer, model, file, source, findings);
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return { findings };
};

const findVariable = (source: ts.SourceFile, name: string): ts.VariableDeclaration | null => {
  let found: ts.VariableDeclaration | null = null;
  const visit = (node: ts.Node): void => {
    if (found) return;
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.name.text === name && node.initializer) {
      found = node;
      return;
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
};

function productionFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === '__tests__' ? [] : productionFiles(path);
    return name.endsWith('.ts') && !name.endsWith('.test.ts') && !name.endsWith('.d.ts') ? [path] : [];
  });
}

const scanned = productionFiles(SRC_ROOT)
  .map((path) => relative(SRC_ROOT, path).split('\\').join('/'))
  .map((file) => scanSource(file, readFileSync(join(SRC_ROOT, file), 'utf8')));

describe('le cliquet de lecture sur les dates (#21110)', () => {
  it('rougit sur un where: { isActive } réintroduit sur les deux délégués', () => {
    const forged = `
      await prisma.communityMember.findMany({ where: { userId, isActive: true } });
      await fastify.prisma.community.findMany({ where: { AND: [{ isActive: true }] } });
      await tx.community.findFirst({ where: { members: { some: { isActive: false } } } });
      await prisma.communityMember.aggregateRaw({ pipeline: [{ $match: { isActive: true } }] });
    `;
    expect(scanSource('forged.ts', forged).findings.map(({ model }) => model)).toEqual([
      'communityMember', 'community', 'communityMember', 'communityMember',
    ]);
  });

  it('rougit sur un select / orderBy isActive des deux délégués', () => {
    const forged = `
      await prisma.community.findUnique({ where: { id }, select: { isActive: true, deletedAt: true } });
      await prisma.communityMember.findFirst({ where: { id }, orderBy: [{ isActive: 'desc' }] });
    `;
    expect(scanSource('forged.ts', forged).findings).toHaveLength(2);
  });

  it('rougit sur un whereClause construit hors de l’appel', () => {
    const forged = `
      const whereClause = { isPrivate: false, isActive: true, OR: [{ name: contains }] };
      await prisma.community.findMany({ where: whereClause });
    `;
    expect(scanSource('forged.ts', forged).findings).toHaveLength(1);
  });

  it('laisse passer Participant, User et Conversation, et les lectures par date', () => {
    const lawful = `
      await prisma.participant.findMany({ where: { isActive: true } });
      await prisma.user.findRaw({ filter: { isActive: true } });
      await prisma.conversation.findMany({ where: { isActive: true } });
      await prisma.communityMember.findMany({ where: { userId, ...unsetOrNull('leftAt') } });
      await prisma.communityMember.aggregateRaw({ pipeline: [{ $match: { leftAt: null } }] });
    `;
    expect(scanSource('lawful.ts', lawful).findings).toEqual([]);
  });

  it('le balayage voit bien la production (un balayage vide resterait vert)', () => {
    expect(scanned).toHaveLength(productionFiles(SRC_ROOT).length);
    expect(scanned.length).toBeGreaterThan(100);
  });

  it('aucune lecture de production des deux délégués ne décide sur isActive', () => {
    expect(scanned.flatMap(({ findings }) => findings)).toEqual([]);
  });
});
