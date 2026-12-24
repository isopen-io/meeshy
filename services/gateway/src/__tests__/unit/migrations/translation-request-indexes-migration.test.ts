/**
 * #26312 — la migration pose les index que `schema.prisma` déclare pour les demandes
 * de traduction, et se rejoue sans rien changer. Prisma ne crée aucun index sur
 * MongoDB : sans l'unique (requesterId, key), deux demandes simultanées lanceraient
 * deux tâches. Le témoin exécute le fichier mongosh lui-même, contre une base simulée.
 *
 * @jest-environment node
 */
import { describe, expect, it } from '@jest/globals';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import vm from 'node:vm';

const PRISMA = resolve(__dirname, '../../../../../../packages/shared/prisma');
const SCRIPT = readFileSync(resolve(PRISMA, 'migrations/2026-12-24-translation-request-indexes.mongodb.js'), 'utf8');
const SCHEMA = readFileSync(resolve(PRISMA, 'schema.prisma'), 'utf8');

type Index = { readonly name: string; readonly key: Record<string, number>; readonly unique?: boolean };

const play = (indexes: Map<string, Index[]>, { env = {}, duplicates = 0 }: { env?: Record<string, string>; duplicates?: number } = {}) => {
  const quits: number[] = [];
  const listOf = (name: string) => indexes.get(name) ?? [];
  vm.runInNewContext(SCRIPT, {
    db: {
      getCollectionNames: () => [...indexes.keys()],
      getCollection: (name: string) => ({
        getIndexes: () => [...listOf(name)],
        dropIndex: (dropped: string) => indexes.set(name, listOf(name).filter((index) => index.name !== dropped)),
        createIndex: (key: Record<string, number>, options: { name: string; unique?: boolean }) => indexes.set(name, [...listOf(name), { key, ...options }]),
        aggregate: () => ({ toArray: () => (duplicates > 0 ? [{ groups: duplicates }] : []) }),
      }),
    },
    process: { env },
    print: () => undefined,
    quit: (code: number) => quits.push(code),
  });
  return quits;
};

const declaredBy = (model: string): string[] => {
  const body = SCHEMA.slice(SCHEMA.indexOf(`model ${model} {`)).split('\n}')[0] ?? '';
  const compound = [...body.matchAll(/@@(unique|index)\(\[([^\]]+)\]\)/g)].map(([, kind, fields]) => `${kind}:${(fields ?? '').replaceAll(' ', '')}`);
  const single = [...body.matchAll(/^ {2}(\w+)\s+[^\n]*(?<!@)@unique/gm)].map(([, field]) => `unique:${field}`);
  return [...compound, ...single].sort();
};
const placedOn = (indexes: Map<string, Index[]>, model: string): string[] =>
  (indexes.get(model) ?? []).map(({ key, unique }) => `${unique ? 'unique' : 'index'}:${Object.keys(key).join(',')}`).sort();

describe('2026-12-24-translation-request-indexes.mongodb.js', () => {
  it.each(['TranslationRequest', 'TranslationDisplayConfig'])('pose sur %s exactement ce que le schéma déclare', (model) => {
    const indexes = new Map<string, Index[]>();
    expect(play(indexes)).toEqual([]);
    expect(declaredBy(model).length).toBeGreaterThan(0);
    expect(placedOn(indexes, model)).toEqual(declaredBy(model));
  });

  it('se rejoue sans rien changer', () => {
    const indexes = new Map<string, Index[]>();
    play(indexes);
    const after = JSON.stringify([...indexes]);
    play(indexes);
    expect(JSON.stringify([...indexes])).toBe(after);
  });

  it('une simulation n’écrit rien', () => {
    const indexes = new Map<string, Index[]>();
    play(indexes, { env: { DRY_RUN: '1' } });
    expect(indexes.size).toBe(0);
  });

  it('un unique bloqué par des doublons est signalé, jamais forcé', () => {
    const indexes = new Map<string, Index[]>([['TranslationRequest', []]]);
    expect(play(indexes, { duplicates: 2 })).toEqual([2]);
    expect(placedOn(indexes, 'TranslationRequest')).not.toContain('unique:requesterId,key');
  });
});
