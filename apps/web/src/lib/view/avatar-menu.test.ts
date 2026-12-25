import { describe, expect, test } from 'bun:test';

import { avatarMenuEntries, type AvatarMenuEntry } from './avatar-menu';

const kinds = (entries: readonly AvatarMenuEntry[]): readonly string[] => entries.map((entry) => entry.kind);

describe('avatarMenuEntries — le menu d’un avatar (#24836, miroir AvatarPersonMenuLaw.doors)', () => {
  test('tout est disponible : stories, photo, profil, écrire, puis les détails de l’hôte', () => {
    const entries = avatarMenuEntries({
      username: 'nour',
      storyRing: { entryStoryId: 's1', unseen: false },
      hasPhoto: true,
      details: true,
      isDirect: false,
      isSelf: false,
      profileShown: false,
    });

    expect(kinds(entries)).toEqual(['story', 'photo', 'profile', 'write', 'details']);
    expect(entries).toContainEqual({ kind: 'story', post: 's1' });
    expect(entries).toContainEqual({ kind: 'profile', username: 'nour' });
  });

  test('une story DÉJÀ VUE garde son entrée : l’anneau existe, le menu ne prime que sur le toucher', () => {
    const entries = avatarMenuEntries({
      username: 'nour',
      storyRing: { entryStoryId: 's1', unseen: false },
      hasPhoto: true,
      details: false,
      isDirect: false,
      isSelf: false,
      profileShown: false,
    });

    expect(kinds(entries)).toEqual(['story', 'photo', 'profile', 'write']);
  });

  test('une story NON VUE garde aussi son entrée, au même rang', () => {
    const entries = avatarMenuEntries({
      username: 'nour',
      storyRing: { entryStoryId: 's1', unseen: true },
      hasPhoto: true,
      details: false,
      isDirect: false,
      isSelf: false,
      profileShown: false,
    });

    expect(kinds(entries)).toEqual(['story', 'photo', 'profile', 'write']);
  });

  test('en conversation DIRECTE avec elle, « écrire » se tait : on y est déjà', () => {
    const entries = avatarMenuEntries({
      username: 'nour',
      storyRing: { entryStoryId: 's1', unseen: false },
      hasPhoto: true,
      details: true,
      isDirect: true,
      isSelf: false,
      profileShown: false,
    });

    expect(kinds(entries)).toEqual(['story', 'photo', 'profile', 'details']);
  });

  test('sur son propre avatar, « écrire » se tait', () => {
    const entries = avatarMenuEntries({
      username: 'nour',
      storyRing: { entryStoryId: 's1', unseen: false },
      hasPhoto: true,
      details: true,
      isDirect: false,
      isSelf: true,
      profileShown: false,
    });

    expect(kinds(entries)).toEqual(['story', 'photo', 'profile', 'details']);
  });

  test('sa fiche déjà à l’écran, « Voir le profil » se tait', () => {
    const entries = avatarMenuEntries({
      username: 'nour',
      storyRing: { entryStoryId: 's1', unseen: false },
      hasPhoto: true,
      details: true,
      isDirect: false,
      isSelf: false,
      profileShown: true,
    });

    expect(kinds(entries)).toEqual(['story', 'photo', 'write', 'details']);
  });

  test('sans photo servie, pas d’entrée photo', () => {
    const entries = avatarMenuEntries({
      username: 'nour',
      storyRing: { entryStoryId: 's1', unseen: false },
      hasPhoto: false,
      details: false,
      isDirect: false,
      isSelf: false,
      profileShown: false,
    });

    expect(kinds(entries)).toEqual(['story', 'profile', 'write']);
  });

  test('sans anneau, pas d’entrée story', () => {
    const entries = avatarMenuEntries({
      username: 'nour',
      hasPhoto: true,
      details: true,
      isDirect: false,
      isSelf: false,
      profileShown: false,
    });

    expect(kinds(entries)).toEqual(['photo', 'profile', 'write', 'details']);
  });

  test('sans pseudo (participant anonyme), ni profil ni écrire — `/u/` n’est pas une adresse', () => {
    expect(avatarMenuEntries({ username: '', details: true })).toEqual([{ kind: 'details' }]);
    expect(avatarMenuEntries({ username: null, details: false })).toEqual([]);
  });

  test('sans porte « écrire » de l’hôte, « écrire » se tait — même hors directe et pour autrui', () => {
    const entries = avatarMenuEntries({
      username: 'nour',
      storyRing: { entryStoryId: 's1', unseen: false },
      hasPhoto: true,
      details: true,
      isDirect: false,
      isSelf: false,
      profileShown: false,
      hasWriteDoor: false,
    });

    expect(kinds(entries)).toEqual(['story', 'photo', 'profile', 'details']);
  });

  test('avec porte « écrire », l’entrée reste — la loi ne la retire que sans gestionnaire', () => {
    const entries = avatarMenuEntries({
      username: 'nour',
      details: false,
      isDirect: false,
      isSelf: false,
      hasWriteDoor: true,
    });

    expect(kinds(entries)).toEqual(['profile', 'write']);
  });

  test('sans hôte de détails, pas d’entrée détails', () => {
    const entries = avatarMenuEntries({
      username: 'nour',
      hasPhoto: true,
      details: false,
      isDirect: false,
      isSelf: false,
      profileShown: false,
    });

    expect(kinds(entries)).toEqual(['photo', 'profile', 'write']);
  });

  test('rien à ouvrir : un menu vide, jamais une entrée morte', () => {
    expect(
      avatarMenuEntries({
        username: '',
        hasPhoto: false,
        details: false,
        isDirect: true,
        isSelf: false,
        profileShown: true,
      }),
    ).toEqual([]);
  });
});
