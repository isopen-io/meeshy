import { describe, expect, test } from 'bun:test';

import { resolveProfileHeroAvatarGestures } from './profile-hero-avatar-gestures';

const UNSEEN = { entryStoryId: 'story-grace-1', unseen: true } as const;
const SEEN = { entryStoryId: 'story-grace-1', unseen: false } as const;

const gestures = (overrides: Partial<Parameters<typeof resolveProfileHeroAvatarGestures>[0]> = {}) =>
  resolveProfileHeroAvatarGestures({
    hasPhoto: true,
    isMuted: false,
    canWrite: true,
    ...overrides,
  });

describe('resolveProfileHeroAvatarGestures — le héros d’une fiche (#24836, miroir ProfileHeroAvatarGestures)', () => {
  test('toucher avec une story NON VUE : la story, même quand une photo existe', () => {
    expect(gestures({ storyRing: UNSEEN }).tap).toBe('story');
    expect(gestures({ storyRing: UNSEEN, hasPhoto: false }).tap).toBe('story');
  });

  test('toucher avec des stories toutes vues : la photo en plein écran', () => {
    expect(gestures({ storyRing: SEEN }).tap).toBe('photo');
  });

  test('toucher sans story : la photo, quand il y en a une', () => {
    expect(gestures().tap).toBe('photo');
  });

  test('toucher sans photo ni story non vue : rien', () => {
    expect(gestures({ hasPhoto: false, storyRing: SEEN }).tap).toBeNull();
    expect(gestures({ hasPhoto: false }).tap).toBeNull();
  });

  test('anneau non vu sans action de story : repli sur la photo, jamais sur rien inventé', () => {
    expect(gestures({ storyRing: UNSEEN, hasStoryAction: false }).tap).toBe('photo');
    expect(gestures({ storyRing: UNSEEN, hasStoryAction: false, hasPhoto: false }).tap).toBeNull();
  });

  test('appui long : stories puis photo, « écrire » en dernier quand on peut écrire', () => {
    expect(gestures({ storyRing: UNSEEN }).menu).toEqual(['story', 'photo', 'write']);
    expect(gestures({ storyRing: SEEN }).menu).toEqual(['story', 'photo', 'write']);
  });

  test('appui long sans story : la photo puis « écrire »', () => {
    expect(gestures().menu).toEqual(['photo', 'write']);
  });

  test('appui long sans action de story : l’anneau ne promet pas une story inouvruble', () => {
    expect(gestures({ storyRing: UNSEEN, hasStoryAction: false }).menu).toEqual(['photo', 'write']);
  });

  test('appui long sans photo : les stories seules (avec « écrire »)', () => {
    expect(gestures({ storyRing: SEEN, hasPhoto: false }).menu).toEqual(['story', 'write']);
  });

  test('sans droit d’écriture, « écrire » ne s’offre pas', () => {
    expect(gestures({ storyRing: SEEN, canWrite: false }).menu).toEqual(['story', 'photo']);
  });

  test('depuis la conversation DIRECTE avec elle, « écrire » se tait', () => {
    expect(gestures({ storyRing: SEEN, isDirect: true }).menu).toEqual(['story', 'photo']);
  });

  test('rien à montrer : pas de menu, pas de toucher', () => {
    const resolved = gestures({ hasPhoto: false, canWrite: false });
    expect(resolved.tap).toBeNull();
    expect(resolved.menu).toEqual([]);
  });

  test('identité grisée (fiche bloquée) : aucun toucher, aucun menu', () => {
    const resolved = gestures({ storyRing: UNSEEN, isMuted: true });
    expect(resolved.tap).toBeNull();
    expect(resolved.menu).toEqual([]);
  });

  test('« Voir le profil » n’apparaît jamais : on est déjà sur sa fiche', () => {
    for (const resolved of [
      gestures({ storyRing: UNSEEN }),
      gestures({ storyRing: SEEN }),
      gestures(),
      gestures({ hasPhoto: false, storyRing: UNSEEN }),
    ]) {
      expect(resolved.menu).not.toContain('profile');
    }
  });

  test('la story n’apparaît qu’une fois dans le menu', () => {
    expect(gestures({ storyRing: UNSEEN }).menu.filter((gesture) => gesture === 'story')).toHaveLength(1);
  });
});
