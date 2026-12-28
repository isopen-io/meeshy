/**
 * #26682 — les réponses d'un commentaire suivent un index jusqu'à leur ordre, jamais un tri en mémoire.
 *
 * Le témoin exécute le FICHIER mongosh lui-même contre une base simulée, puis confronte son index à celui que
 * `schema.prisma` déclare et à l'ordre que le service demande.
 *
 * @jest-environment node
 */

import { describe, it, expect } from '@jest/globals';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import vm from 'node:vm';

const PRISMA = resolve(__dirname, '../../../../../../packages/shared/prisma');
const SCRIPT = readFileSync(resolve(PRISMA, 'migrations/2026-12-28-comment-replies-index.mongodb.js'), 'utf8');
const SCHEMA = readFileSync(resolve(PRISMA, 'schema.prisma'), 'utf8');

type Index = { readonly name: string; readonly key: Record<string, number>; readonly partialFilterExpression?: Record<string, unknown> };

const OLD: Index = { name: 'PostComment_parentId_idx', key: { parentId: 1 } };
const NEW: Index = { name: 'PostComment_parentId_createdAt_id_idx', key: { parentId: 1, createdAt: 1, _id: 1 } };

const database = (seed: readonly Index[]) => {
  const state = { indexes: [...seed], journal: [] as string[] };
  const collection = {
    getIndexes: () => [...state.indexes],
    createIndex: (key: Record<string, number>, options: { name: string }) => {
      state.journal.push(`create ${options.name}`);
      state.indexes = [...state.indexes, { key, ...options }];
    },
    dropIndex: (name: string) => {
      state.journal.push(`drop ${name}`);
      state.indexes = state.indexes.filter((index) => index.name !== name);
    },
  };
  return { state, db: { getCollectionNames: () => ['PostComment'], getCollection: () => collection } };
};

const run = ({ db }: ReturnType<typeof database>, env: Record<string, string> = {}): readonly string[] => {
  const printed: string[] = [];
  vm.runInNewContext(SCRIPT, {
    db, process: { env }, print: (line: string) => printed.push(line), quit: (code: number) => printed.push(`quit ${code}`),
  });
  return printed;
};

describe('2026-12-28-comment-replies-index.mongodb.js', () => {
  it('pose l’index que le schéma déclare, et garde l’ancien', () => {
    const base = database([OLD]);
    run(base);
    const start = SCHEMA.indexOf('model PostComment {');
    const model = SCHEMA.slice(start, SCHEMA.indexOf('\n}', start));

    expect(base.state.indexes).toEqual([OLD, NEW]);
    expect(model).toContain(`@@index([parentId, createdAt, id], map: "${NEW.name}")`);
    expect(model).not.toContain('@@index([parentId])');
  });

  it('se rejoue sans rien changer', () => {
    const base = database([OLD]);
    run(base);
    expect(run(base)).toContain('Créés (0) :');
    expect(base.state.journal).toEqual([`create ${NEW.name}`]);
  });

  it('ne retire l’ancien que sur demande, et seulement si le nouveau existait déjà', () => {
    const base = database([OLD]);
    run(base, { DROP_REDUNDANT: '1' });
    expect(base.state.indexes).toEqual([OLD, NEW]);
    run(base, { DROP_REDUNDANT: '1' });
    expect(base.state.indexes).toEqual([NEW]);
  });

  it('DRY_RUN=1 n’écrit rien et annonce l’index', () => {
    const base = database([OLD]);
    expect(run(base, { DRY_RUN: '1' })).toEqual(expect.arrayContaining(['Créés (1) :', `  + PostComment.${NEW.name}`]));
    expect(base.state.journal).toEqual([]);
  });

  it('un index de même clé mais partiel est signalé (sortie 2), jamais remplacé', () => {
    const partial: Index = { name: 'partiel', key: NEW.key, partialFilterExpression: { deletedAt: null } };
    const base = database([partial]);
    expect(run(base)).toContain('quit 2');
    expect(base.state.indexes).toEqual([partial]);
  });
});
