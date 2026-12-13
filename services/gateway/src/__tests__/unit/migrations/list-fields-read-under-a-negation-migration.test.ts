/**
 * #23627 — la migration pose la liste VIDE là où la clé MANQUE, sur les trois
 * listes qu'une négation de production interroge, ne touche rien d'autre, et se
 * rejoue sans effet. Le témoin exécute le FICHIER mongosh dans un contexte
 * isolé, contre des collections simulées.
 *
 * La PORTÉE est gardée ici aussi, et c'est le témoin le plus utile du lot :
 * `CallSession.invitedUserIds` ne doit PAS être repris — l'exclusion de
 * l'absence y est le verdict juste (#22268), et l'écrire serait 796 lignes
 * touchées pour aucun changement de comportement.
 *
 * @jest-environment node
 */

import { describe, it, expect } from '@jest/globals';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import vm from 'node:vm';

const SCRIPT = resolve(
  __dirname,
  '../../../../../../packages/shared/prisma/migrations/2026-12-13-list-fields-read-under-a-negation.mongodb.js'
);

type Doc = Record<string, unknown> & { _id: string };

const matches = (doc: Doc, filter: Record<string, unknown>): boolean =>
  Object.entries(filter).every(([key, cond]) => {
    const value = doc[key];
    if (cond !== null && typeof cond === 'object' && !Array.isArray(cond)) {
      const op = cond as Record<string, unknown>;
      if ('$exists' in op) return (value !== undefined) === op.$exists;
      if ('$gt' in op) return String(value) > String(op.$gt);
      return false;
    }
    return value === cond;
  });

const fakeDatabase = (collections: Readonly<Record<string, Doc[]>>) => {
  const asked: string[] = [];
  const getCollection = (name: string) => {
    asked.push(name);
    const docs = collections[name] ?? [];
    const rows = (filter: Record<string, unknown>) =>
      docs.filter((doc) => matches(doc, filter)).sort((a, b) => a._id.localeCompare(b._id));
    return {
      countDocuments: (filter: Record<string, unknown>) => rows(filter).length,
      find: (filter: Record<string, unknown>) => ({
        sort: () => ({ limit: (n: number) => ({ toArray: () => rows(filter).slice(0, n) }) }),
      }),
      updateOne: (filter: Record<string, unknown>, update: { $set: Record<string, unknown> }) => {
        const doc = docs.find((row) => matches(row, filter));
        if (doc === undefined) return { modifiedCount: 0 };
        Object.assign(doc, update.$set);
        return { modifiedCount: 1 };
      },
    };
  };
  return { collections, asked, db: { getCollection } };
};

const run = (database: ReturnType<typeof fakeDatabase>, env: Record<string, string> = {}): string => {
  const printed: string[] = [];
  vm.runInNewContext(readFileSync(SCRIPT, 'utf8'), {
    db: database.db,
    process: { env },
    print: (line: string) => printed.push(line),
  });
  return printed.join('\n');
};

const monde = () => ({
  Post: [
    { _id: 'p1', visibility: 'EXCEPT' },
    { _id: 'p2', visibility: 'EXCEPT', visibilityUserIds: [] },
    { _id: 'p3', visibility: 'ONLY', visibilityUserIds: ['u1'] },
  ] as Doc[],
  GameSeason: [{ _id: 'g1', stars: 8 }, { _id: 'g2', stars: 3, claimedSteps: [1] }] as Doc[],
  CallRecording: [{ _id: 'r1' }] as Doc[],
  CallSession: [{ _id: 'c1' }] as Doc[],
});

describe('2026-12-13-list-fields-read-under-a-negation.mongodb.js', () => {
  it('à blanc : compte chaque liste absente et n’écrit RIEN', () => {
    const database = fakeDatabase(monde());

    const journal = run(database);

    expect(journal).toContain('mode À BLANC');
    expect(journal).toContain('Post.visibilityUserIds — lignes sans la clé : 1');
    expect(journal).toContain('GameSeason.claimedSteps — lignes sans la clé : 1');
    expect(journal).toContain('CallRecording.consentedUserIds — lignes sans la clé : 1');
    expect(database.collections.Post[0]!.visibilityUserIds).toBeUndefined();
    expect(database.collections.GameSeason[0]!.claimedSteps).toBeUndefined();
    expect(database.collections.CallRecording[0]!.consentedUserIds).toBeUndefined();
  });

  it('APPLY : pose la liste vide là où la clé manque, et ne touche aucune liste déjà là', () => {
    const database = fakeDatabase(monde());

    run(database, { APPLY: '1' });

    expect(database.collections.Post[0]!.visibilityUserIds).toEqual([]);
    expect(database.collections.Post[1]!.visibilityUserIds).toEqual([]);
    expect(database.collections.Post[2]!.visibilityUserIds).toEqual(['u1']);
    expect(database.collections.GameSeason[0]!.claimedSteps).toEqual([]);
    expect(database.collections.GameSeason[1]!.claimedSteps).toEqual([1]);
    expect(database.collections.CallRecording[0]!.consentedUserIds).toEqual([]);
  });

  it('rejouée, elle ne trouve plus rien', () => {
    const database = fakeDatabase(monde());
    run(database, { APPLY: '1' });

    const journal = run(database, { APPLY: '1' });

    expect(journal).toContain('Post.visibilityUserIds — lignes sans la clé : 0');
    expect(journal).toContain('GameSeason.claimedSteps — lignes sans la clé : 0');
    expect(journal).toContain('CallRecording.consentedUserIds — lignes sans la clé : 0');
  });

  it('la PORTÉE exclut `CallSession` : la collection n’est pas même ouverte', () => {
    const database = fakeDatabase(monde());

    run(database, { APPLY: '1' });

    expect(database.asked).toEqual(['Post', 'GameSeason', 'CallRecording']);
    expect(database.collections.CallSession[0]!.invitedUserIds).toBeUndefined();
  });

  it('le journal ne cite ni nom ni contenu — seulement des comptes et le champ lu', () => {
    const database = fakeDatabase(monde());

    const journal = run(database, { APPLY: '1' });

    expect(journal).toContain('lue par le fil (buildPostVisibilityOrFilter, branche EXCEPT)');
    expect(journal).not.toMatch(/\bp1\b|\bp3\b|\bg1\b|\br1\b|\bu1\b/);
  });
});
