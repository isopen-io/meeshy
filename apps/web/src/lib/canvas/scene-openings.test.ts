import { describe, expect, test } from 'bun:test';

import type { CanvasScene } from './document';
import { sceneHasOpenings } from './scene-openings';

const sceneOf = (kind: string, payload: Readonly<Record<string, unknown>>): CanvasScene =>
  ({ id: 's', objects: [{ id: 'o', kind, payload }] }) as unknown as CanvasScene;

describe('une scène s’ouvre dès qu’elle porte un lien sûr ou une personne mentionnée (#26804)', () => {
  test('un lien mène à une adresse, même sous une forme que ce lecteur ne dessine pas encore', () => {
    const forms = ['link.card', 'link.pill', 'link.note', 'link.forme-a-venir'];
    const opened = forms.filter((templateId) => sceneHasOpenings(sceneOf('sticker', { templateId, slots: { linkUrl: 'https://meeshy.me/post/1' } })));
    expect(opened).toEqual(forms);
  });

  test('un texte qui mentionne une personne s’ouvre, un « @pseudo » écrit à la main non', () => {
    expect(sceneHasOpenings(sceneOf('text', { text: '@amani', referenceUserId: 'u1' }))).toBe(true);
    expect(sceneHasOpenings(sceneOf('text', { text: '@amani' }))).toBe(false);
  });

  test('ni un emoji, ni un lieu, ni une adresse refusée ne s’ouvrent', () => {
    expect(sceneHasOpenings(sceneOf('sticker', { emoji: '🎉' }))).toBe(false);
    expect(sceneHasOpenings(sceneOf('sticker', { templateId: 'location.card', slots: { placeName: 'Douala' } }))).toBe(false);
    expect(sceneHasOpenings(sceneOf('sticker', { templateId: 'link.card', slots: { linkUrl: 'javascript:alert(1)' } }))).toBe(false);
    expect(sceneHasOpenings(sceneOf('media', { templateId: 'link.card', slots: { linkUrl: 'https://meeshy.me' } }))).toBe(false);
  });
});
