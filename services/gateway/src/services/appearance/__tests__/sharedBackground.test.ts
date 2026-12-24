/**
 * #26356 — le fond commun tel qu'il sort, et ce que le fil annonce d'un changement : une
 * ligne pour un autre fond, aucune pour son seul voile ou son seul flou.
 */
import { describe, it, expect } from '@jest/globals';
import Fastify from 'fastify';
import vectors from '@meeshy/shared/fixtures/conversation-background.vectors.json';
import type { SharedBackground, SharedConversationBackground } from '@meeshy/shared/types/conversation-appearance';
import { servedSharedBackground, sharedBackgroundChange, sharedBackgroundJsonSchema } from '../sharedBackground';

const FILE = '65f0a1b2c3d4e5f607182930';
const OTHER_FILE = '65f0a1b2c3d4e5f607182931';
const shared = (background: SharedConversationBackground): SharedBackground => ({ v: 1, background });

const PHOTO = shared({ kind: 'photo', attachmentId: FILE, veil: 0.2, blur: 0 });
const ZELLIGE = shared({ kind: 'design', pack: 'heritages', design: 'zellige' });
const LAGON = shared({ kind: 'solid', color: 'lagon' });

describe('sharedBackgroundChange', () => {
  it.each([
    ['aucun fond, puis une couleur', null, LAGON, 'set'],
    ['une couleur, puis une autre', LAGON, shared({ kind: 'solid', color: 'azur' }), 'set'],
    ['un modèle, puis un autre du même pack', ZELLIGE, shared({ kind: 'design', pack: 'heritages', design: 'bogolan' }), 'set'],
    ['le même nom de modèle, dans un autre pack', ZELLIGE, shared({ kind: 'design', pack: 'animes', design: 'zellige' }), 'set'],
    ['une photo, puis une autre', PHOTO, shared({ kind: 'photo', attachmentId: OTHER_FILE, veil: 0.2, blur: 0 }), 'set'],
    ['une couleur, puis une photo', LAGON, PHOTO, 'set'],
    ['un fond, puis celui d’origine', PHOTO, null, 'reset'],
  ] as const)('%s', (_label, before, after, change) => {
    expect(sharedBackgroundChange(before, after)).toBe(change);
  });

  it.each([
    ['aucun fond, et toujours aucun', null, null],
    ['le même modèle', ZELLIGE, ZELLIGE],
    ['le voile seul', PHOTO, shared({ kind: 'photo', attachmentId: FILE, veil: 0.6, blur: 0 })],
    ['le flou seul', PHOTO, shared({ kind: 'photo', attachmentId: FILE, veil: 0.2, blur: 12 })],
  ])('%s : rien à annoncer', (_label, before, after) => {
    expect(sharedBackgroundChange(before, after)).toBeNull();
  });
});

describe('servedSharedBackground', () => {
  it.each([
    ['une photo', PHOTO],
    ['une vidéo', shared({ kind: 'video', attachmentId: FILE, veil: 0, blur: 0 })],
    ['un modèle', ZELLIGE],
    ['une couleur', LAGON],
  ])('%s sort telle quelle', (_label, stored) => {
    expect(servedSharedBackground(stored)).toEqual(stored);
  });

  it.each([
    ['absente', undefined],
    ['vide', null],
    ['illisible', 'lagon'],
    ['d’un fond inconnu', { v: 1, background: { kind: 'hologram' } }],
    ['« rien de choisi »', { v: 1, background: { kind: 'signature' } }],
  ])('une valeur %s se sert null', (_label, stored) => {
    expect(servedSharedBackground(stored)).toBeNull();
  });
});

describe('sharedBackgroundJsonSchema', () => {
  const through = async (value: unknown) => {
    const app = Fastify();
    const schema = { response: { 200: { type: 'object', properties: { sharedBackground: sharedBackgroundJsonSchema } } } };
    app.get('/', { schema }, async () => ({ sharedBackground: value }));
    const { sharedBackground } = (await app.inject('/')).json() as { sharedBackground: unknown };
    await app.close();
    return sharedBackground;
  };

  const served = [...vectors.elected.map(({ shared: stored }) => servedSharedBackground(stored)), PHOTO, null];

  it('nomme chaque champ que le contrat sert : aucun ne s’efface en route', async () => {
    expect(new Set(served.flatMap((value) => (value ? [value.background.kind] : [])))).toEqual(new Set(['design', 'solid', 'photo', 'video']));
    expect(await Promise.all(served.map(through))).toEqual(served);
  });

  it('ne laisse rien partir à côté', async () => {
    expect(await through({ ...LAGON, by: 'u-1', background: { ...LAGON.background, grain: 2 } })).toEqual(LAGON);
  });
});
