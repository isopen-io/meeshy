import { describe, expect, test } from 'bun:test';

import { SCENE_LINK_STYLES } from '@meeshy/shared/utils/scene-sticker-style';

import { linkFaceOf, placeCardOf } from './link-face';
import { sceneLinkAddress } from './scene-openings';

/** Ce qu'un sticker de lien ou de lieu montre (#25082, #26804). */
const POST = '66f0c0ffee0000000000c0de';
const link = (templateId: string, slots: Record<string, unknown> = {}) => ({
  emoji: '🔗',
  templateId,
  slots: { linkUrl: 'https://www.exemple.fr/a?b=1', linkHost: 'exemple.fr', ...slots },
});

describe('linkFaceOf — la forme, le titre et l’hôte d’un lien posé', () => {
  test('les six formes se lisent, avec l’hôte et sans l’adresse', () => {
    expect(SCENE_LINK_STYLES.map((form) => linkFaceOf(link(form)))).toEqual(SCENE_LINK_STYLES.map((form) => ({ form, host: 'exemple.fr' })));
  });

  test('le titre de la page se lit quand il existe, coupé à la borne partagée', () => {
    expect(linkFaceOf(link('link.card', { linkTitle: ' La page ' }))?.title).toBe('La page');
    const long = linkFaceOf(link('link.card', { linkTitle: 'x'.repeat(60) }))?.title;
    expect(long).toBe(`${'x'.repeat(27)}…`);
  });

  test('un titre qui répète l’hôte ne se lit pas deux fois', () => {
    expect(linkFaceOf(link('link.dark', { linkTitle: 'exemple.fr' }))).toEqual({ form: 'link.dark', host: 'exemple.fr' });
  });

  test('l’hôte montré est celui de l’adresse, jamais celui que la charge prétend', () => {
    expect(linkFaceOf(link('link.pill', { linkHost: 'meeshy.me' }))?.host).toBe('exemple.fr');
  });

  test('une adresse refusée garde l’hôte écrit, et n’ouvre rien', () => {
    const payload = link('link.pill', { linkUrl: 'javascript:alert(1)' });
    expect(linkFaceOf(payload)?.host).toBe('exemple.fr');
    expect(sceneLinkAddress(payload)).toBeNull();
  });

  test('une forme inconnue ou un autre sticker laisse le repli 🔗', () => {
    expect(linkFaceOf(link('link.futur'))).toBeNull();
    expect(linkFaceOf({ templateId: 'time.pill', slots: {} })).toBeNull();
    expect(linkFaceOf({ templateId: 'link.card' })).toBeNull();
  });

  test('des emplacements qui ne sont pas des chaînes ne cassent rien', () => {
    expect(linkFaceOf(link('link.card', { linkUrl: 3, linkHost: { a: 1 }, linkTitle: null }))).toBeNull();
  });
});

describe('sceneLinkAddress — ce que le toucher a le droit d’ouvrir', () => {
  test('http et https s’ouvrent, tout le reste est refusé', () => {
    expect(sceneLinkAddress(link('link.card'))).toBe('https://www.exemple.fr/a?b=1');
    for (const linkUrl of ['javascript:alert(1)', 'file:///etc/passwd', 'https://moi:secret@exemple.fr', 'data:text/html,x', '']) {
      expect(sceneLinkAddress(link('link.card', { linkUrl }))).toBeNull();
    }
  });

  test('une forme inconnue reste un lien ; un sticker qui n’est pas un lien n’ouvre rien', () => {
    expect(sceneLinkAddress(link('link.futur'))).toBe('https://www.exemple.fr/a?b=1');
    expect(sceneLinkAddress({ templateId: 'cat.animes.calin', slots: { linkUrl: 'https://exemple.fr' } })).toBeNull();
    expect(sceneLinkAddress({ emoji: '🔥' })).toBeNull();
  });

  test('une adresse Meeshy de contenu reste une adresse', () => {
    expect(sceneLinkAddress(link('link.card', { linkUrl: `https://meeshy.me/reel/${POST}` }))).toBe(`https://meeshy.me/reel/${POST}`);
  });
});

describe('placeCardOf — la carte de lieu', () => {
  test('le nom et le détail se lisent ; sans détail, le nom seul', () => {
    expect(placeCardOf({ templateId: 'location.card', slots: { placeName: 'Café Central', placeDetail: 'Douala' } })).toEqual({ name: 'Café Central', detail: 'Douala' });
    expect(placeCardOf({ templateId: 'location.card', slots: { placeName: 'Café Central' } })).toEqual({ name: 'Café Central' });
  });

  test('sans nom, ou sur un autre gabarit, le repli reste', () => {
    expect(placeCardOf({ templateId: 'location.card', slots: {} })).toBeNull();
    expect(placeCardOf({ templateId: 'location.pill', slots: { placeName: 'Café' } })).toBeNull();
  });
});
