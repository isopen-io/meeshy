import { describe, expect, test } from 'bun:test';

import { fixtureSearchMessages, fixtureSearchPosts } from './fixtures-global-search';

describe('la recherche générale en fixtures (#25825)', () => {
  test('un message se trouve par le texte servi au lecteur, avec sa conversation et son auteur', () => {
    const { hits, nextCursor } = fixtureSearchMessages('déploiement');
    expect(nextCursor).toBeNull();
    const hit = hits.find((candidate) => candidate.id === 'm1');
    expect(hit?.content).toBe('Bonjour ! Est-ce que le déploiement a fini cette nuit ?');
    expect(hit?.servedLanguage).toBe('fr');
    expect(hit?.originalContent).toBe('Good morning! Did the deployment finish last night?');
    expect(hit?.conversation.title).toBe('Équipe déploiement');
    expect(hit?.sender?.displayName).toBe('Amina Diallo');
  });

  test('un message sans le mot cherché, ou vide, n’est pas rendu', () => {
    const { hits } = fixtureSearchMessages('déploiement');
    expect(hits.every((hit) => hit.content.toLocaleLowerCase('fr').includes('déploiement'))).toBe(true);
    expect(fixtureSearchMessages('zzz-introuvable').hits).toEqual([]);
  });

  test('un post se trouve par son texte, sans casse', () => {
    const { posts, nextCursor } = fixtureSearchPosts('MARCHÉ');
    expect(nextCursor).toBeNull();
    expect(posts.length).toBeGreaterThan(0);
    expect(posts.every((post) => (post.content ?? '').toLocaleLowerCase('fr').includes('marché'))).toBe(true);
    expect(fixtureSearchPosts('zzz-introuvable').posts).toEqual([]);
  });
});
