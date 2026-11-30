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
 * la valeur RENDUE qui s'écrit. Un `.map(...)` est traversé, lui : son rappel compose les lignes écrites. Une
 * écriture IMBRIQUÉE (`user.update({ data: { communityMemberships: … } })`, `community.create({ data: { members: … } })`)
 * est jugée sur le modèle de sa RELATION ; un `data` qui n'est pas un littéral est refusé sur ces deux modèles, sauf
 * inventaire raisonné (`NON_LITERAL_DATA`).
 *
 * Portée : `services/gateway/src`. Mesuré au lot (revue adversariale) : `services/agent` et `scripts/` n'écrivent
 * pas la paire. Un receveur aliasé (`const m = prisma.communityMember`) ou indexé (`prisma[model]`) n'est pas vu.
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
const RELATION_MODEL: Readonly<Record<string, string>> = {
  members: 'communityMember',
  communityMemberships: 'communityMember',
  createdCommunities: 'community',
  community: 'community',
};
const WRITTEN_ARGUMENTS = new Set(['data', 'create', 'update']);
const NON_LITERAL = '(data non littéral)';

/**
 * Un `data` qui n'est pas un littéral (variable, paramètre) ne se lit pas : le balayage le refuse sur ces deux
 * modèles, sauf ici, avec la raison qui dit pourquoi aucune clé de la paire ne peut y être.
 */
const NON_LITERAL_DATA: Readonly<Record<string, string>> = {
  'routes/communities/settings.ts':
    'PUT /communities/:id compose `updateData` champ par champ depuis le corps validé (nom, description, avatar, bannière, isPrivate, requiresJoinApproval, puis identifiant) — aucune clé de la paire',
};

type Finding = { readonly file: string; readonly model: string; readonly key: string; readonly line: number };

const propertyName = (node: ts.ObjectLiteralElementLike): string | undefined =>
  node.name && (ts.isIdentifier(node.name) || ts.isStringLiteral(node.name)) ? node.name.text : undefined;

type Key = { readonly key: string; readonly model: string; readonly at: ts.Node };

const literalKeysUnder = (node: ts.Node, model: string): readonly Key[] => {
  if (ts.isCallExpression(node) && ts.isIdentifier(node.expression)) return [];
  if (ts.isObjectLiteralExpression(node)) {
    return node.properties.flatMap((p): readonly Key[] => {
      const key = propertyName(p);
      if (!key || !(ts.isPropertyAssignment(p) || ts.isShorthandPropertyAssignment(p))) {
        return ts.isSpreadAssignment(p) ? literalKeysUnder(p.expression, model) : [];
      }
      const own: Key = { key, model, at: p };
      return ts.isPropertyAssignment(p) ? [own, ...literalKeysUnder(p.initializer, RELATION_MODEL[key] ?? model)] : [own];
    });
  }
  const nested: Key[] = [];
  ts.forEachChild(node, (child) => {
    nested.push(...literalKeysUnder(child, model));
  });
  return nested;
};

const isReadableData = (node: ts.Expression): boolean =>
  ts.isObjectLiteralExpression(node) ||
  ts.isArrayLiteralExpression(node) ||
  (ts.isCallExpression(node) && (ts.isIdentifier(node.expression) || ts.isPropertyAccessExpression(node.expression)));

const scanSource = (file: string, text: string): { readonly writes: number; readonly findings: readonly Finding[] } => {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  let writes = 0;
  const findings: Finding[] = [];
  const lineOf = (at: ts.Node) => source.getLineAndCharacterOfPosition(at.getStart()).line + 1;
  const visit = (node: ts.Node): void => {
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      WRITE_METHODS.has(node.expression.name.text) &&
      ts.isPropertyAccessExpression(node.expression.expression)
    ) {
      const model = node.expression.expression.name.text;
      const paired = model in PAIR_KEYS;
      if (paired) writes += 1;
      const argument = node.arguments[0];
      if (argument && ts.isObjectLiteralExpression(argument)) {
        argument.properties
          .filter((p) => WRITTEN_ARGUMENTS.has(propertyName(p) ?? ''))
          .forEach((p) => {
            const value = ts.isPropertyAssignment(p) ? p.initializer : undefined;
            if (paired && (!value || !isReadableData(value)) && !(file in NON_LITERAL_DATA)) {
              findings.push({ file, model, key: NON_LITERAL, line: lineOf(p) });
            }
            if (!value) return;
            literalKeysUnder(value, model)
              .filter(({ key, model: owner }) => PAIR_KEYS[owner]?.has(key))
              .forEach(({ key, model: owner, at }) => findings.push({ file, model: owner, key, line: lineOf(at) }));
          });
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

  it('il attribue une écriture IMBRIQUÉE au modèle de la relation, et refuse un `data` qu’il ne peut pas lire', () => {
    const forged = `
      await prisma.user.update({ where: { id }, data: { communityMemberships: { updateMany: { where: {}, data: { leftAt: at } } } } });
      await prisma.community.create({ data: { name, members: { create: { userId, isActive: true } } } });
      await prisma.communityMember.update({ where: { id }, data: payload });
      await prisma.post.update({ where: { id }, data: { deletedAt: at } });
    `;
    expect(scanSource('forged.ts', forged).findings.map(({ model, key }) => `${model}.${key}`)).toEqual([
      'communityMember.leftAt',
      'communityMember.isActive',
      'communityMember.(data non littéral)',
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
