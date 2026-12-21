import { describe, it, expect } from 'vitest';
import { ObjectV3Schema } from '../types/canvas-v3';
import {
  SCENE_LINK_URL_SLOT,
  isSafeSceneLinkUrl,
  sceneLinkSlotIssues,
} from '../utils/scene-link';

const stickerWithLink = (url: unknown) => ({
  id: 'o1',
  kind: 'sticker',
  anchor: { t: 'free', x: 0.5, y: 0.5 },
  plane: 'fg',
  z: 1,
  transform: { scale: 1, rotation: 0, opacity: 1 },
  payload: { emoji: '🔗', templateId: 'link.card', slots: { [SCENE_LINK_URL_SLOT]: url, linkHost: 'meeshy.me' } },
});

const messagesOf = (input: unknown): string[] => {
  const parsed = ObjectV3Schema.safeParse(input);
  return parsed.success ? [] : parsed.error.issues.map((issue) => issue.message);
};

describe("un lien posé sur une scène n'ouvre que le web (#25072)", () => {
  it.each(['https://meeshy.me/p/abc', 'http://example.org', 'HTTPS://Example.org/a?b=c#d'])(
    'admet %s',
    (url) => {
      expect(isSafeSceneLinkUrl(url)).toBe(true);
    },
  );

  it.each([
    'javascript:alert(1)',
    'JavaScript:alert(1)',
    'file:///etc/passwd',
    'data:text/html,<script>alert(1)</script>',
    'meeshy://conversation/1',
    'ftp://example.org',
    'https://user:secret@example.org',
    'https://',
    'https://exa mple.org',
    ' https://example.org',
    'https://example.org/\n',
    '',
  ])('refuse %j', (url) => {
    expect(isSafeSceneLinkUrl(url)).toBe(false);
  });

  it('refuse ce qui n’est pas une chaîne', () => {
    expect(isSafeSceneLinkUrl(42)).toBe(false);
    expect(isSafeSceneLinkUrl(null)).toBe(false);
  });

  it('refuse une adresse trop longue', () => {
    expect(isSafeSceneLinkUrl(`https://example.org/${'a'.repeat(2100)}`)).toBe(false);
  });

  it('des emplacements sans lien ne disent rien', () => {
    expect(sceneLinkSlotIssues({ text: 'Bonjour' })).toEqual([]);
    expect(sceneLinkSlotIssues(undefined)).toEqual([]);
  });

  it('un lien dangereux dans les emplacements se dit', () => {
    expect(sceneLinkSlotIssues({ [SCENE_LINK_URL_SLOT]: 'javascript:alert(1)' })).toEqual(['SCENE_LINK_UNSAFE']);
  });

  it('le contrat du fil admet un sticker-lien sûr', () => {
    expect(messagesOf(stickerWithLink('https://meeshy.me'))).toEqual([]);
  });

  it('le contrat du fil refuse un sticker-lien dangereux', () => {
    expect(messagesOf(stickerWithLink('javascript:alert(1)'))).toEqual(['SCENE_LINK_UNSAFE']);
  });

  it('une scène sans lien reste valide à l’identique', () => {
    const ancien = { ...stickerWithLink('x'), payload: { emoji: '🔥', templateId: 'love.heartFrame', slots: {} } };
    expect(messagesOf(ancien)).toEqual([]);
  });
});
