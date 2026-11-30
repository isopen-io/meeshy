/**
 * #21104 — aucun site n'écrit la paire `isActive` + date d'une communauté ou d'un membre À LA MAIN.
 *
 * Huit sites recopiaient `{ isActive: false, leftAt }` / `{ isActive: true, leftAt: null }` et un neuvième
 * `{ isActive, deletedAt: isActive ? null : new Date() }`. Rien n'empêchait le dixième d'écrire l'une sans l'autre —
 * et toutes les lectures décident sur `isActive` pendant que les étapes suivantes du plan liront la date. La paire
 * ne s'écrit plus que par `services/community-activity-pair.ts`, dont une valeur se SPREADE dans le `data`.
 *
 * Le balayage lit l'AST (pas un `grep`) : il trouve chaque appel d'écriture Prisma sur `communityMember` / `community`,
 * quel que soit le receveur (`fastify.prisma`, `prisma`, `tx`), et refuse une clé de la paire posée en littéral dans
 * ce que l'appel ÉCRIT (`data`, et `create` / `update` d'un `upsert`) — un `where` qui LIT `isActive` reste permis,
 * et les arguments d'une fonction nommée (`communityActivity({ isActive, at })`) ne sont pas une écriture : c'est
 * la valeur RENDUE qui s'écrit. Un `.map(...)` est traversé, lui : son rappel compose les lignes écrites.
 *
 * @jest-environment node
 */

import { describe, it, expect } from '@jest/globals';
import { readFileSync, readdirSync, statSync } from 'fs';
import { join, relative } from 'path';
import * as ts from 'typescript';

const SRC_ROOT = join(__dirname, '..');
const SOURCE_OF_TRUTH = 'services/community-activity-pair.ts';

const WRITE_METHODS = new Set(['create', 'createMany', 'update', 'updateMany', 'upsert']);
const PAIR_KEYS: Readonly<Record<string, ReadonlySet<string>>> = {
  communityMember: new Set(['isActive', 'leftAt']),
  community: new Set(['isActive', 'deletedAt']),
};
const WRITTEN_ARGUMENTS = new Set(['data', 'create', 'update']);

type Finding = { readonly file: string; readonly model: string; readonly key: string; readonly line: number };

const propertyName = (node: ts.ObjectLiteralElementLike): string | undefined =>
  node.name && (ts.isIdentifier(node.name) || ts.isStringLiteral(node.name)) ? node.name.text : undefined;

const literalKeysUnder = (node: ts.Node): readonly { readonly key: string; readonly at: ts.Node }[] => {
  const own = ts.isObjectLiteralExpression(node)
    ? node.properties.flatMap((p) => {
        const key = propertyName(p);
        return key && (ts.isPropertyAssignment(p) || ts.isShorthandPropertyAssignment(p)) ? [{ key, at: p as ts.Node }] : [];
      })
    : [];
  const nested: { key: string; at: ts.Node }[] = [];
  if (ts.isCallExpression(node) && ts.isIdentifier(node.expression)) return own;
  ts.forEachChild(node, (child) => {
    nested.push(...literalKeysUnder(child));
  });
  return [...own, ...nested];
};

const scanSource = (file: string, text: string): { readonly writes: number; readonly findings: readonly Finding[] } => {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  let writes = 0;
  const findings: Finding[] = [];
  const visit = (node: ts.Node): void => {
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      WRITE_METHODS.has(node.expression.name.text) &&
      ts.isPropertyAccessExpression(node.expression.expression) &&
      node.expression.expression.name.text in PAIR_KEYS
    ) {
      const model = node.expression.expression.name.text;
      const keys = PAIR_KEYS[model];
      writes += 1;
      const argument = node.arguments[0];
      if (argument && ts.isObjectLiteralExpression(argument)) {
        argument.properties
          .filter((p): p is ts.PropertyAssignment => ts.isPropertyAssignment(p) && WRITTEN_ARGUMENTS.has(propertyName(p) ?? ''))
          .flatMap((p) => literalKeysUnder(p.initializer))
          .filter(({ key }) => keys.has(key))
          .forEach(({ key, at }) =>
            findings.push({ file, model, key, line: source.getLineAndCharacterOfPosition(at.getStart()).line + 1 }),
          );
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return { writes, findings };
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
  .filter((file) => file !== SOURCE_OF_TRUTH)
  .map((file) => scanSource(file, readFileSync(join(SRC_ROOT, file), 'utf8')));

describe('la paire isActive + date ne s’écrit que par sa source unique (#21104)', () => {
  it('le balayage tombe sur une paire écrite à la main, quel que soit le receveur ou la méthode', () => {
    const forged = `
      await fastify.prisma.communityMember.update({ where: { id }, data: { isActive: false, leftAt } });
      await tx.community.update({ where: { id }, data: { deletedAt: new Date() } });
      await prisma.communityMember.upsert({ where: { id }, create: { communityId }, update: { isActive: true } });
      await prisma.communityMember.createMany({ data: rows.map((r) => ({ ...r, leftAt: null })) });
    `;
    expect(scanSource('forged.ts', forged).findings.map(({ model, key }) => `${model}.${key}`)).toEqual([
      'communityMember.isActive',
      'communityMember.leftAt',
      'community.deletedAt',
      'communityMember.isActive',
      'communityMember.leftAt',
    ]);
  });

  it('il laisse passer un `where` qui LIT isActive et une valeur de la source unique spreadée', () => {
    const lawful = `
      await prisma.communityMember.updateMany({ where: { userId, isActive: true }, data: { ...memberDeparture(at) } });
      await prisma.community.update({ where: { id, isActive: true }, data: { ...communityActivity({ isActive, at }) } });
    `;
    expect(scanSource('lawful.ts', lawful)).toEqual({ writes: 2, findings: [] });
  });

  it('le balayage voit bien les écritures de production (un balayage vide resterait vert)', () => {
    expect(scanned.reduce((total, { writes }) => total + writes, 0)).toBeGreaterThanOrEqual(12);
  });

  it('aucun site de production n’écrit la paire à la main', () => {
    expect(scanned.flatMap(({ findings }) => findings)).toEqual([]);
  });
});
