import { describe, expect, test } from 'bun:test';

import { authorAccentColor } from '@meeshy/shared/utils/conversation-colors';

import type { StoryPlaybackGroup } from '@/lib/stories/playback';

import { authorLabel, storyViewerIdentity } from './story-identity';

const myGroup: StoryPlaybackGroup = {
  authorId: 'u-moi',
  author: { id: 'u-moi', displayName: 'Inès Diallo', username: 'ines' },
  stories: [{ id: 's1', author: { id: 'u-moi', displayName: 'Inès Diallo', username: 'ines' }, createdAt: '2026-12-01T10:00:00.000Z' }],
  isMine: true,
  hasUnseen: false,
  latestAt: 0,
};

describe('storyViewerIdentity — ma propre story porte mon nom, comme iOS', () => {
  test('ni « Votre story » ni « VS » : mon nom et mes initiales, dans toutes les langues', () => {
    const identity = storyViewerIdentity({ group: myGroup, story: myGroup.stories[0], language: 'en' });
    expect(authorLabel(myGroup)).toBe('Inès Diallo');
    expect(identity?.name).toBe('Inès Diallo');
    expect(identity?.name).not.toContain('Votre story');
    expect(identity?.initials).not.toBe('VS');
    expect(identity?.initials).toBe('ID');
  });

  test('sur ma story, l’identité ne mène toujours pas à ma fiche', () => {
    const identity = storyViewerIdentity({ group: myGroup, story: myGroup.stories[0], language: 'fr' });
    expect(identity?.profileUsername).toBeUndefined();
  });
});

describe('storyViewerIdentity — l’avatar sans photo prend la couleur de l’auteur', () => {
  test('la même que l’anneau « déjà fait » du rail : authorAccentColor(id, nom)', () => {
    const identity = storyViewerIdentity({ group: myGroup, story: myGroup.stories[0], language: 'fr' });
    expect(identity?.avatarColor).toBe(authorAccentColor('u-moi', 'Inès Diallo'));
  });
});
