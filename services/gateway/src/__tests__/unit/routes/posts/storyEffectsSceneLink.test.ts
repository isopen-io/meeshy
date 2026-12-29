/**
 * #25072 — un lien posé sur la scène d'un post, d'un réel ou d'une story voyage dans un sticker à gabarit
 * (`templateId: 'link.*'`, adresse dans `slots.linkUrl`). La passerelle le CONSERVE tel quel, et refuse
 * une adresse qui n'est pas du web (`javascript:`, `file:`…) sur les deux formes qu'elle reçoit :
 * la forme v1 (`stickerObjects`) et la forme v3 non stricte (`scenes[].objects`).
 */
import { StoryEffectsSchema } from '../../../../routes/posts/types';

const linkSticker = (linkUrl: unknown) => ({
  id: 'lien-1',
  emoji: '🔗',
  templateId: 'link.card',
  slots: { linkUrl, linkTitle: 'Meeshy', linkHost: 'meeshy.me' },
  x: 0.5,
  y: 0.5,
  scale: 1,
});

const sceneSticker = (linkUrl: unknown) => ({
  v: 3,
  scenes: [{
    id: 's1',
    objects: [{
      id: 'lien-1',
      kind: 'sticker',
      anchor: { t: 'free', x: 0.5, y: 0.5 },
      plane: 'fg',
      z: 1,
      transform: { scale: 1, rotation: 0, opacity: 1 },
      payload: { emoji: '🔗', templateId: 'link.card', slots: { linkUrl } },
    }],
  }],
});

describe('forme v1 — stickerObjects', () => {
  it('conserve un lien https, emplacements compris', () => {
    const parsed = StoryEffectsSchema.safeParse({ stickerObjects: [linkSticker('https://meeshy.me/p/1')] });
    expect(parsed.success).toBe(true);
    expect(parsed.success && parsed.data.stickerObjects?.[0]).toMatchObject({
      templateId: 'link.card',
      slots: { linkUrl: 'https://meeshy.me/p/1', linkTitle: 'Meeshy', linkHost: 'meeshy.me' },
    });
  });

  it.each(['javascript:alert(1)', 'file:///etc/passwd', 'https://banque.fr@pirate.io', 42])('refuse %j', (url) => {
    expect(StoryEffectsSchema.safeParse({ stickerObjects: [linkSticker(url)] }).success).toBe(false);
  });

  it('un ancien sticker à gabarit, sans lien, reste admis à l’identique', () => {
    const ancien = { id: 'c1', emoji: '❤️', templateId: 'love.heartFrame', slots: { date: '1 septembre' } };
    expect(StoryEffectsSchema.safeParse({ stickerObjects: [ancien] }).success).toBe(true);
  });

  it('des emplacements illisibles (non-objet) ne sont pas lus comme un lien', () => {
    expect(StoryEffectsSchema.safeParse({ stickerObjects: [{ id: 'c1', emoji: '🔥', slots: 'x' }] }).success).toBe(true);
  });
});

describe('forme v3 non stricte — scenes[].objects', () => {
  it('admet un lien http', () => {
    expect(StoryEffectsSchema.safeParse(sceneSticker('http://example.org')).success).toBe(true);
  });

  it('refuse un lien javascript:', () => {
    expect(StoryEffectsSchema.safeParse(sceneSticker('javascript:alert(1)')).success).toBe(false);
  });
});

describe('la carte d’une publication posée sur une scène (#26806)', () => {
  const slots = {
    linkUrl: 'https://meeshy.me/reel/66f0c0ffee0000000000c0de',
    linkHost: 'meeshy.me',
    linkContent: 'REEL',
  };

  it('traverse la passerelle avec sa marque, sans aucune donnée de la publication', () => {
    const parsed = StoryEffectsSchema.safeParse({ stickerObjects: [{ ...linkSticker(slots.linkUrl), slots }] });
    expect(parsed.success && parsed.data.stickerObjects?.[0]).toMatchObject({ templateId: 'link.card', slots });
  });

  it('traverse aussi la forme v3', () => {
    const scene = sceneSticker(slots.linkUrl);
    const [first] = scene.scenes;
    const [object] = first!.objects;
    const carried = { ...scene, scenes: [{ ...first!, objects: [{ ...object!, payload: { ...object!.payload, slots } }] }] };
    const parsed = StoryEffectsSchema.safeParse(carried);
    expect(parsed.success).toBe(true);
    expect(JSON.stringify(parsed.success && parsed.data)).toContain('"linkContent":"REEL"');
  });

  it.each(['link.button', 'link.outline', 'link.dark', 'link.note'])('admet la forme %s (#26804)', (templateId) => {
    const parsed = StoryEffectsSchema.safeParse({ stickerObjects: [{ ...linkSticker('https://meeshy.me/p/1'), templateId }] });
    expect(parsed.success && parsed.data.stickerObjects?.[0]).toMatchObject({ templateId });
  });
});
