/**
 * #26888 — LISTER LES APPARTENANCES D'UN COMPTE NE DEMANDE JAMAIS LA RELATION
 * `conversation`. Elle est requise au schéma : une appartenance qui a survécu à
 * sa conversation ferait rejeter toute la liste. Le site unique de la jointure
 * est `withExistingConversations`.
 *
 * Une lecture bornée à des conversations nommées (`conversationId`) n'est pas
 * visée : l'appelant tient déjà ces conversations.
 *
 * @jest-environment node
 */
import { describe, it, expect } from '@jest/globals';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import * as ts from 'typescript';

const SRC = join(__dirname, '..');

const sourcesUnder = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === '__tests__' ? [] : sourcesUnder(path);
    return entry.name.endsWith('.ts') && !entry.name.endsWith('.test.ts') ? [path] : [];
  });

const property = (node: ts.Expression | undefined, name: string): ts.Expression | undefined => {
  if (node === undefined || !ts.isObjectLiteralExpression(node)) return undefined;
  const found = node.properties.find((entry) => entry.name !== undefined && ts.isIdentifier(entry.name) && entry.name.text === name);
  if (found === undefined) return undefined;
  if (ts.isPropertyAssignment(found)) return found.initializer;
  return ts.isShorthandPropertyAssignment(found) ? found.name : undefined;
};

const listsMembershipsThroughTheRelation = (call: ts.CallExpression): boolean => {
  const callee = call.expression;
  if (!ts.isPropertyAccessExpression(callee) || callee.name.text !== 'findMany') return false;
  if (!ts.isPropertyAccessExpression(callee.expression) || callee.expression.name.text !== 'participant') return false;
  const [args] = call.arguments;
  const where = property(args, 'where');
  const asked = property(property(args, 'select'), 'conversation') ?? property(property(args, 'include'), 'conversation');
  return asked !== undefined && property(where, 'userId') !== undefined && property(where, 'conversationId') === undefined;
};

const offendersIn = (path: string, text: string): string[] => {
  const source = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true);
  const found: string[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node) && listsMembershipsThroughTheRelation(node)) {
      found.push(`${path}:${source.getLineAndCharacterOfPosition(node.getStart()).line + 1}`);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
};

describe('lister les appartenances d’un compte', () => {
  it('ne passe jamais par la relation requise `conversation`', () => {
    const files = sourcesUnder(SRC);
    expect(files.length).toBeGreaterThan(500);
    const offenders = files.flatMap((path) => {
      const text = readFileSync(path, 'utf8');
      return text.includes('participant.findMany') ? offendersIn(relative(SRC, path), text) : [];
    });
    expect(offenders).toEqual([]);
  });

  it('la garde reconnaît la forme interdite, et laisse passer une lecture bornée à une conversation', () => {
    const read = (where: string) => `prisma.participant.findMany({ where: ${where}, select: { id: true, conversation: { select: { type: true } } } })`;
    expect(offendersIn('a.ts', read('{ userId, isActive: true }'))).toEqual(['a.ts:1']);
    expect(offendersIn('a.ts', read('{ userId: { in: ids }, conversationId }'))).toEqual([]);
    expect(offendersIn('a.ts', 'prisma.participant.findMany({ where: { userId }, select: { id: true } })')).toEqual([]);
  });
});
