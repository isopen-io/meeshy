import { describe, expect, it } from 'vitest';

import vectors from '../../fixtures/conversation-background.vectors.json';
import { mayChangeCommonSettings, sharedBackgroundScope } from '../../utils/conversation-common-settings';
import {
  BACKGROUND_MEDIA_LIMITS,
  electConversationBackground,
  explicitSignature,
  isMediaBackground,
  parseConversationAppearance,
  parseSharedBackground,
  readConversationAppearance,
  readSharedBackground,
  refuseBackgroundMedia,
} from '../conversation-appearance';

const ATTACHMENT = '65f0a1b2c3d4e5f607182930';
const video = { kind: 'video', attachmentId: ATTACHMENT, veil: 0.35, blur: 0 } as const;
const photo = { kind: 'photo', attachmentId: ATTACHMENT, veil: 0.2, blur: 4 } as const;

describe('#26356 — une vidéo comme fond', () => {
  it('se range comme une photo : une pièce, un voile, un flou', () => {
    const appearance = { v: 1, background: video, accent: null, animate: true };
    expect(parseConversationAppearance(appearance)).toEqual(appearance);
    expect(readConversationAppearance(appearance)).toEqual(appearance);
  });

  it.each([
    ['voile hors pas', { ...video, veil: 0.33 }],
    ['flou > 24', { ...video, blur: 25 }],
    ['sans pièce', { kind: 'video', veil: 0, blur: 0 }],
    ['un son demandé', { ...video, sound: true }],
  ])('refuse à l’écriture : %s', (_label, background) => {
    expect(parseConversationAppearance({ v: 1, background, accent: null, animate: true })).toBeNull();
  });

  it('une image et une vidéo sont des fonds de FICHIER, les autres non', () => {
    expect([photo, video].every(isMediaBackground)).toBe(true);
    expect([{ kind: 'signature' }, { kind: 'solid', color: 'lagon' }, { kind: 'design', pack: 'a', design: 'b' }].some((b) => isMediaBackground(b as never))).toBe(false);
  });
});

describe('#26356 — le fond commun à l’écriture', () => {
  it('lit un fond, ou son retrait', () => {
    expect(parseSharedBackground({ v: 1, background: photo })).toEqual({ kind: 'set', shared: { v: 1, background: photo } });
    expect(parseSharedBackground({ v: 1, background: video })).toEqual({ kind: 'set', shared: { v: 1, background: video } });
    expect(parseSharedBackground(null)).toEqual({ kind: 'cleared' });
  });

  it.each([
    ['Signature : « aucun fond commun » s’écrit null', { v: 1, background: { kind: 'signature' } }],
    ['un accent n’est jamais commun', { v: 1, background: photo, accent: 'lagon' }],
    ['version 2', { v: 2, background: photo }],
    ['kind inconnu', { v: 1, background: { kind: 'hologram' } }],
    ['absent', undefined],
    ['chaîne', 'photo'],
  ])('refuse : %s', (_label, input) => {
    expect(parseSharedBackground(input)).toEqual({ kind: 'invalid' });
  });

  it('se relit sans erreur chez un client, illisible compris', () => {
    expect(readSharedBackground({ v: 1, background: photo })).toEqual(photo);
    for (const unreadable of [null, undefined, 'x', {}, { v: 1, background: { kind: 'signature' } }, { v: 1, background: { kind: 'hologram' } }]) {
      expect(readSharedBackground(unreadable)).toBeNull();
    }
  });
});

describe('#26356 — le fond peint (vecteurs communs aux trois clients)', () => {
  it.each(vectors.elected)('$_label', ({ personal, shared, expected }) => {
    const appearance = readConversationAppearance({ v: 1, background: personal, accent: null, animate: true });
    expect(electConversationBackground({ personal: appearance.background, shared: readSharedBackground(shared) })).toEqual(expected);
  });

  it.each(vectors.explicitSignature)('la Signature choisie par-dessus un commun : $conversationType', ({ conversationType, expected }) => {
    expect(explicitSignature(conversationType)).toEqual(expected);
    expect(parseSharedBackground({ v: 1, background: expected }).kind).toBe('set');
  });
});

describe('#26356 — les fichiers admis (vecteurs communs aux trois clients)', () => {
  it('les limites sont celles des vecteurs', () => {
    expect(BACKGROUND_MEDIA_LIMITS).toEqual(vectors.limits);
  });

  it.each(vectors.media)('$_label', ({ input, expected }) => {
    expect(refuseBackgroundMedia(input)).toBe(expected);
  });
});

describe('#26356 — qui règle les réglages communs (vecteurs communs aux trois clients)', () => {
  it.each(vectors.rights)('$_label', ({ input, expected }) => {
    expect(mayChangeCommonSettings(input)).toBe(expected.common);
    expect(sharedBackgroundScope(input)).toBe(expected.background);
  });
});
