/**
 * MIGRATION 022 — poser le défaut des champs qu'une négation lit, sur les
 * documents qui n'en portent pas la clé (#8309, complétée par #23683).
 *
 * Elle n'avait AUCUN témoin, et elle ne s'exécutait pas : sa première
 * instruction ombrait le global `db`. Ce témoin exécute le FICHIER mongosh dans
 * un contexte isolé, contre des collections simulées — la seule mesure qui
 * distingue « la syntaxe est valide » de « le script démarre ».
 *
 * @jest-environment node
 */

import { describe, it, expect } from '@jest/globals';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import vm from 'node:vm';

const SCRIPT = resolve(__dirname, '../../../../../../scripts/migrations/mongodb/022_backfill_fields_read_under_negation.js');

type Doc = Record<string, unknown>;

const missingKey = (doc: Doc, filter: Doc): boolean =>
  Object.entries(filter).every(([field, condition]) => {
    const exists = (condition as { $exists?: boolean }).$exists;
    return exists === undefined ? doc[field] === condition : (doc[field] !== undefined) === exists;
  });

const fakeDatabase = (collections: Readonly<Record<string, Doc[]>>) => {
  const asked: string[] = [];
  const collection = (name: string) => {
    const docs = collections[name] ?? [];
    return {
      countDocuments: (filter: Doc) => docs.filter((doc) => missingKey(doc, filter)).length,
      updateMany: (filter: Doc, update: { $set: Doc }) => {
        const touched = docs.filter((doc) => missingKey(doc, filter));
        for (const doc of touched) Object.assign(doc, update.$set);
        return { modifiedCount: touched.length };
      },
    };
  };
  const database = new Proxy({} as Record<string, unknown>, {
    get: (_t, key) => {
      if (key === 'getSiblingDB') return () => database;
      if (key === 'getCollection') return (name: string) => collection(name);
      asked.push(String(key));
      return collection(String(key));
    },
  });
  return { collections, asked, db: database };
};

const run = (database: ReturnType<typeof fakeDatabase>): string => {
  const printed: string[] = [];
  vm.runInNewContext(readFileSync(SCRIPT, 'utf8'), { db: database.db, print: (line: string) => printed.push(line) });
  return printed.join('\n');
};

const monde = () => ({
  Post: [{ _id: 'p1' }, { _id: 'p2', visibilityUserIds: ['u1'] }] as Doc[],
  CallRecording: [{ _id: 'r1' }] as Doc[],
  Message: [{ _id: 'm1' }, { _id: 'm2', isViewOnce: true, isBlurred: true, isEncrypted: true }] as Doc[],
  MessageAttachment: [{ _id: 'a1' }] as Doc[],
  Notification: [{ _id: 'n1' }, { _id: 'n2', isRead: true }] as Doc[],
  GameSeason: [{ _id: 'g1' }, { _id: 'g2', claimedSteps: [1] }] as Doc[],
  Report: [{ _id: 'q1' }, { _id: 'q2', priority: 1 }] as Doc[],
});

describe('022_backfill_fields_read_under_negation.js (#23683)', () => {
  it('démarre — c’est ce qu’elle ne faisait pas : `const db = db.getSiblingDB(…)` jetait avant toute écriture', () => {
    expect(() => run(fakeDatabase(monde()))).not.toThrow();
  });

  it('pose le défaut là où la clé MANQUE, et ne touche aucune valeur déjà posée', () => {
    const database = fakeDatabase(monde());

    run(database);

    expect(database.collections.Post[0]!.visibilityUserIds).toEqual([]);
    expect(database.collections.Post[1]!.visibilityUserIds).toEqual(['u1']);
    expect(database.collections.CallRecording[0]!.consentedUserIds).toEqual([]);
    expect(database.collections.CallRecording[0]!.requiredUserIds).toEqual([]);
    expect(database.collections.Message[0]!.isViewOnce).toBe(false);
    expect(database.collections.Message[1]!.isViewOnce).toBe(true);
    expect(database.collections.MessageAttachment[0]!.isViewOnce).toBe(false);
    expect(database.collections.Notification[0]!.isRead).toBe(false);
    expect(database.collections.Notification[1]!.isRead).toBe(true);
  });

  it('couvre les DEUX champs ajoutés par #23683 — la récompense de saison et la file de modération', () => {
    const database = fakeDatabase(monde());

    run(database);

    expect(database.collections.GameSeason[0]!.claimedSteps).toEqual([]);
    expect(database.collections.GameSeason[1]!.claimedSteps).toEqual([1]);
    expect(database.collections.Report[0]!.priority).toBe(0);
    expect(database.collections.Report[1]!.priority).toBe(1);
  });

  it('couvre les TROIS booléens de protection, sur les DEUX collections (#23691)', () => {
    const database = fakeDatabase(monde());

    run(database);

    for (const champ of ['isViewOnce', 'isBlurred', 'isEncrypted']) {
      expect(database.collections.Message[0]![champ]).toBe(false);
      expect(database.collections.MessageAttachment[0]![champ]).toBe(false);
      // Une protection POSÉE ne se lève jamais : la migration ne touche que l'absence.
      expect(database.collections.Message[1]![champ]).toBe(true);
    }
  });

  it('rejouée, elle ne trouve plus rien — l’idempotence est sa prémisse de lanceur', () => {
    const database = fakeDatabase(monde());
    run(database);

    const journal = run(database);

    expect(journal).toContain('0 sans la clé, 0 complétés, 0 restants (OK)');
    expect(journal).not.toContain('ÉCHEC');
  });

  it('le journal compte, et ne cite ni nom ni contenu', () => {
    const journal = run(fakeDatabase(monde()));

    expect(journal).toContain('Post.visibilityUserIds');
    expect(journal).toMatch(/1 sans la clé, 1 complétés, 0 restants \(OK\)/);
    expect(journal).not.toMatch(/\bp1\b|\bu1\b|\bg2\b|\bq2\b/);
  });
});
