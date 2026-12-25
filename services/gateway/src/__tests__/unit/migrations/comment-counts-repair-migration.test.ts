/**
 * #26460 — la remise d'accord du nombre de commentaires avec les commentaires qu'il compte.
 *
 * Le témoin exécute le FICHIER mongosh lui-même (`helpers/mongosh-script.ts`), jamais une copie de sa règle.
 *
 * @jest-environment node
 */

import { describe, it, expect } from '@jest/globals';
import { fakeDatabase, runMongoshScript, type FakeDatabase, type Row, type ScriptRun } from '../../helpers/mongosh-script';

const run = (database: FakeDatabase, options?: ScriptRun) => runMongoshScript('2026-12-25-comment-counts-repair.mongodb.js', database, options);

const LONG_AGO = new Date('2026-01-01T00:00:00.000Z');
const REMOVED = { deletedAt: LONG_AGO };
const post = (id: string, commentCount: number, more: object = {}): Row => ({ _id: id, commentCount, updatedAt: LONG_AGO, ...more });
const comment = (id: string, postId: string, parentId: string | null, replyCount: number, more: object = {}): Row =>
  ({ _id: id, postId, parentId, replyCount, updatedAt: LONG_AGO, ...more });

/** Un post décompté deux fois de trop, un juste, un vidé, un retiré ; un fil dont le parent annonce une réponse de trop. */
const seed = () => ({
  Post: [post('p-negatif', -2), post('p-juste', 1), post('p-vide', 4), post('p-retire', 9, REMOVED), post('p-vierge', 0)],
  PostComment: [
    comment('c1', 'p-negatif', null, 2),
    comment('c1-r1', 'p-negatif', 'c1', 0),
    comment('c1-r2', 'p-negatif', 'c1', 0, REMOVED),
    comment('c2', 'p-juste', null, 0),
    comment('c3', 'p-vide', null, 5, REMOVED),
    comment('c4', 'p-retire', null, 0),
  ],
});

const contentOf = (database: FakeDatabase, collection: string, id: string) =>
  (database.rows.get(collection) ?? []).find(({ _id }) => _id === id) as Row;

describe('la remise d’accord du nombre de commentaires', () => {
  it('compte les commentaires et les réponses qui ne sont pas retirés, jusqu’à zéro quand il n’en reste aucun', () => {
    const database = fakeDatabase(seed());

    run(database);

    expect(contentOf(database, 'Post', 'p-negatif').commentCount).toBe(2);
    expect(contentOf(database, 'Post', 'p-vide').commentCount).toBe(0);
    expect(contentOf(database, 'PostComment', 'c1').replyCount).toBe(1);
  });

  it('laisse un nombre juste, et ce qui est retiré, exactement comme ils sont', () => {
    const database = fakeDatabase(seed());

    run(database);

    expect(contentOf(database, 'Post', 'p-juste')).toEqual(post('p-juste', 1));
    expect(contentOf(database, 'Post', 'p-vierge')).toEqual(post('p-vierge', 0));
    expect(contentOf(database, 'Post', 'p-retire')).toEqual(post('p-retire', 9, REMOVED));
    expect(contentOf(database, 'PostComment', 'c3')).toEqual(comment('c3', 'p-vide', null, 5, REMOVED));
    expect((contentOf(database, 'Post', 'p-negatif').updatedAt as Date).getTime()).toBeGreaterThan(LONG_AGO.getTime());
  });

  it('à blanc, compte et cite sans rien écrire', () => {
    const database = fakeDatabase(seed());
    const before = JSON.stringify([...database.rows]);

    const report = run(database, { env: { DRY_RUN: '1' } });

    expect(JSON.stringify([...database.rows])).toBe(before);
    expect(report).toContain('Post.commentCount — nombres faux : 2 (p-negatif, p-vide)\n  dont négatifs : 1');
    expect(report).not.toContain('réparés');
  });

  it('une seconde passe ne trouve plus rien et ne réécrit rien', () => {
    const database = fakeDatabase(seed());
    run(database);
    const after = JSON.stringify([...database.rows]);

    const report = run(database);

    expect(JSON.stringify([...database.rows])).toBe(after);
    expect(report.match(/réparés : 0/g)).toHaveLength(2);
  });

  it('un commentaire né dont le compte arrive n’est pas un écart : relu après l’attente, il est laissé', () => {
    const database = fakeDatabase({ Post: [post('p-vif', 0)], PostComment: [comment('c-vif', 'p-vif', null, 0)] });

    const report = run(database, { whileSettling: () => database.rows.set('Post', [post('p-vif', 1)]) });

    expect(contentOf(database, 'Post', 'p-vif')).toEqual(post('p-vif', 1));
    expect(report).toContain('en mouvement pendant le relevé, laissés : 1');
  });
});
