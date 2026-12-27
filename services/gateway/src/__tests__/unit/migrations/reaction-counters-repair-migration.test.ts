/**
 * #26455 — la remise d'accord des compteurs de réactions avec les réactions qu'ils comptent.
 *
 * Le témoin exécute le FICHIER mongosh lui-même (`helpers/mongosh-script.ts`), jamais une copie de sa règle.
 *
 * @jest-environment node
 */

import { describe, it, expect } from '@jest/globals';
import { fakeDatabase, runMongoshScript, type FakeDatabase, type Row, type ScriptRun } from '../../helpers/mongosh-script';

const run = (database: FakeDatabase, options?: ScriptRun) => runMongoshScript('2026-12-25-reaction-counters-repair.mongodb.js', database, options);

const LONG_AGO = new Date('2026-01-01T00:00:00.000Z');
const reactions = (key: string, content: string, emojis: readonly string[]): Row[] =>
  emojis.map((emoji, n) => ({ _id: `${content}-${n}`, [key]: content, emoji }));

const seed = () => ({
  PostReaction: [...reactions('postId', 'p-juste', ['❤️', '🔥']), ...reactions('postId', 'p-dessous', ['❤️', '❤️', '🔥'])],
  Post: [
    { _id: 'p-juste', reactionSummary: { '🔥': 1, '❤️': 1 }, reactionCount: 2, likeCount: 2, updatedAt: LONG_AGO },
    { _id: 'p-dessous', reactionSummary: { '❤️': 1 }, reactionCount: 1, likeCount: 1, updatedAt: LONG_AGO },
    { _id: 'p-sans-ligne', reactionSummary: { '👍': 3, '❤️': 0 }, reactionCount: 3, likeCount: 7, updatedAt: LONG_AGO },
    { _id: 'p-vierge', reactionSummary: null, reactionCount: 0, likeCount: 0, updatedAt: LONG_AGO },
  ],
  CommentReaction: reactions('commentId', 'c-nom', ['$oid', 'a.b']),
  PostComment: [{ _id: 'c-nom', updatedAt: LONG_AGO }],
  Reaction: reactions('messageId', 'm-dessous', ['🎉', '🎉']),
  Message: [{ _id: 'm-dessous', reactionSummary: { '🎉': 1 }, reactionCount: 1, updatedAt: LONG_AGO }],
});

const contentOf = (database: FakeDatabase, collection: string, id: string) =>
  (database.rows.get(collection) ?? []).find(({ _id }) => _id === id) as Row;

describe('la remise d’accord des compteurs de réactions', () => {
  it('les lignes font foi : résumé, total et likeCount repartent d’elles, y compris quand il n’en reste aucune', () => {
    const database = fakeDatabase(seed());

    run(database);

    expect(contentOf(database, 'Post', 'p-dessous')).toMatchObject({ reactionSummary: { '❤️': 2, '🔥': 1 }, reactionCount: 3, likeCount: 3 });
    expect(contentOf(database, 'Post', 'p-sans-ligne')).toMatchObject({ reactionCount: 0, likeCount: 0 });
    expect(contentOf(database, 'Post', 'p-sans-ligne').reactionSummary).toEqual({});
    expect(contentOf(database, 'Message', 'm-dessous')).toMatchObject({ reactionSummary: { '🎉': 2 }, reactionCount: 2 });
  });

  it('un message ne reçoit pas de likeCount, qu’il ne porte pas', () => {
    const database = fakeDatabase(seed());
    run(database);
    expect(contentOf(database, 'Message', 'm-dessous')).not.toHaveProperty('likeCount');
  });

  it('un nom que Prisma ne relirait pas n’entre dans aucun compte et se dénombre', () => {
    const database = fakeDatabase(seed());

    const report = run(database);

    expect(contentOf(database, 'PostComment', 'c-nom')).toMatchObject({ reactionSummary: { 'a.b': 1 }, reactionCount: 1, likeCount: 1 });
    expect(report).toContain('réactions dont le nom n\'est pas un emoji lisible : 1');
  });

  it('seul un contenu réparé avance sa date : une lecture par date y trouve le compteur juste', () => {
    const database = fakeDatabase(seed());

    run(database);

    expect((contentOf(database, 'Post', 'p-dessous').updatedAt as Date).getTime()).toBeGreaterThan(LONG_AGO.getTime());
    expect(contentOf(database, 'Post', 'p-juste').updatedAt).toBe(LONG_AGO);
    expect(contentOf(database, 'Post', 'p-vierge').updatedAt).toBe(LONG_AGO);
  });

  it('à blanc, compte et cite sans rien écrire', () => {
    const database = fakeDatabase(seed());
    const before = JSON.stringify([...database.rows]);

    const report = run(database, { env: { DRY_RUN: '1' } });

    expect(JSON.stringify([...database.rows])).toBe(before);
    expect(report).toContain('Post — compteurs faux : 2 (p-dessous, p-sans-ligne)');
    expect(report).not.toContain('réparés');
  });

  it('une seconde passe ne trouve plus rien et ne réécrit rien', () => {
    const database = fakeDatabase(seed());
    run(database);
    const after = JSON.stringify([...database.rows]);

    const report = run(database);

    expect(JSON.stringify([...database.rows])).toBe(after);
    expect(report.match(/réparés : 0/g)).toHaveLength(3);
  });

  it('une réaction en cours d’écriture n’est pas un écart : relue après l’attente, elle est laissée', () => {
    const database = fakeDatabase({
      PostReaction: reactions('postId', 'p-vif', ['❤️']),
      Post: [{ _id: 'p-vif', reactionSummary: { '❤️': 2 }, reactionCount: 2, likeCount: 2, updatedAt: LONG_AGO }],
    });

    const report = run(database, {
      whileSettling: () => database.rows.set('PostReaction', [...reactions('postId', 'p-vif', ['❤️']), { _id: 'arrivée', postId: 'p-vif', emoji: '❤️' }]),
    });

    expect(contentOf(database, 'Post', 'p-vif')).toMatchObject({ reactionCount: 2, updatedAt: LONG_AGO });
    expect(report).toContain('en mouvement pendant le relevé, laissés : 1');
  });
});
