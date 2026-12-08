import { describe, expect, test } from 'bun:test';

import { STICKER_LINE_HEIGHT, fitStickerText, stickerTextWidth } from '@meeshy/shared/types/sticker-pack';
import { CREATOR_STICKER_FILM_BOUNDS, STICKER_FILM_REFUSAL_REASONS } from '@meeshy/shared/utils/sticker-film-format';

import { boxFromDrag, defaultZone, draftFilmOf, draftFilmRefusals, draftItemOf, draftProblems, filmRefusalKey, kindOf, manifestOf, problemItem, problemKey, slugOf, submitRefusalKey } from './draft';
import type { DraftItem, PackDraft } from './draft';
import { packSlotsFor, renderInstantSvg } from './render';

import { sampleStickerFilm, stickerFilmFile } from '@/test-support/sticker-film-sample';

/**
 * PROPOSER UN PACK SE RÉSUME À DÉPOSER SES IMAGES ET LUI DONNER UN NOM (#9141)
 * — tout le reste se déduit, et ce que l'éditeur accepte, la passerelle
 * l'accepte (même validation).
 */

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d]);
const GIF_FRAME = [0x21, 0xf9, 0x04, 0, 0, 0, 0, 0];
const ANIMATED_GIF = new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 1, 0, 1, 0, ...GIF_FRAME, ...GIF_FRAME]);

const file = (name: string, bytes: Uint8Array<ArrayBuffer>, type: string) => new File([bytes], name, { type });

const item = async (name: string, bytes: Uint8Array<ArrayBuffer> = PNG, type = 'image/png', taken: ReadonlySet<string> = new Set()): Promise<DraftItem> => {
  const made = await draftItemOf(file(name, bytes, type), taken, name);
  if (made === null) throw new Error('not an image');
  return made;
};

describe('le brouillon d’un pack', () => {
  test('l’adresse vient du nom, sans accent ni ponctuation', () => {
    expect(slugOf('Chats de Paris !')).toBe('chats-de-paris');
    expect(slugOf('  Été — à Nîmes  ')).toBe('ete-a-nimes');
    expect(slugOf('x'.repeat(40)).length).toBe(24);
  });

  test('le genre se LIT dans les octets : un GIF qui bouge est cinématique, un PNG est fixe', async () => {
    const still = await item('bonjour_le-monde.png');
    const moving = await item('dodo.gif', ANIMATED_GIF, 'image/gif');
    expect([still.key, still.title, kindOf(still)]).toEqual(['bonjour-le-monde', 'Bonjour le monde', 'static']);
    expect(kindOf(moving)).toBe('cinematic');
    expect(kindOf({ ...still, instant: true })).toBe('instant');
    expect(await draftItemOf(file('notes.txt', new Uint8Array([1, 2, 3]), 'text/plain'), new Set(), 'x')).toBeNull();
  });

  test('deux fichiers du même nom ne se disputent pas leur clé', async () => {
    const second = await item('chat.png', PNG, 'image/png', new Set(['chat']));
    expect(second.key).toBe('chat-2');
  });

  test('un brouillon complet donne un manifeste que la passerelle accepte, avec ses fichiers nommés', async () => {
    const draft: PackDraft = {
      name: 'Chats de Paris',
      description: 'Des chats sur les quais',
      author: 'Studio Minou',
      items: [await item('a.png'), await item('b.gif', ANIMATED_GIF, 'image/gif'), { ...(await item('c.png')), instant: true, zones: [defaultZone(0)] }],
    };
    expect(draftProblems(draft)).toEqual([]);
    const { manifest, files } = manifestOf(draft);
    expect(manifest.items.map((i) => [i.kind, i.asset])).toEqual([
      ['static', 'a.png'],
      ['cinematic', 'b.gif'],
      ['instant', 'c.png'],
    ]);
    expect([...files.keys()]).toEqual(['a.png', 'b.gif', 'c.png']);
  });

  test('un Instant dont le texte le plus long déborderait est signalé sur SON sticker', async () => {
    const tight = { ...defaultZone(0), box: { x: 10, y: 10, width: 120, height: 40 }, maxLength: 30 };
    const draft: PackDraft = {
      name: 'Pack',
      description: 'Desc',
      author: 'Moi',
      items: [await item('a.png'), await item('b.png'), { ...(await item('c.png')), instant: true, zones: [tight] }],
    };
    const problems = draftProblems(draft);
    expect(problems.map((p) => [problemItem(p), problemKey(p)])).toContainEqual([2, 'stickerPacks.problem.longestOverflows']);
  });

  test('un pack de moins de trois stickers le dit', async () => {
    const problems = draftProblems({ name: 'Pack', description: 'D', author: 'A', items: [await item('a.png')] });
    expect(problems.map(problemKey)).toContain('stickerPacks.problem.count');
  });

  test('une zone tracée à l’écran est ramenée dans le carré du sticker, jamais plus petite qu’utile', () => {
    expect(boxFromDrag({ x: 200, y: 200 }, { x: 10, y: 150 }, 2)).toEqual({ x: 20, y: 300, width: 380, height: 100 });
    expect(boxFromDrag({ x: 250, y: 250 }, { x: 251, y: 251 }, 2)).toEqual({ x: 480, y: 480, width: 32, height: 32 });
  });
});

/**
 * UN STICKER ANIMÉ PAR SON FILM (#22860) — le créateur joint le JSON de son animation ; l'éditeur le juge par la
 * loi même de la passerelle (`judgeStickerFilm`), avant tout envoi, et dit ce qu'elle refuse et où.
 */
describe('le film d’un sticker animé', () => {
  test('un film que la loi admet est prêt, avec sa durée', async () => {
    const film = await draftFilmOf(stickerFilmFile(sampleStickerFilm()));
    expect(film.refusals).toEqual([]);
    expect(film.timing).toEqual({ frames: 90, loopFrom: 0 });
  });

  test('un fichier qui n’est pas une animation est refusé, sans faire tomber l’éditeur', async () => {
    const notJson = await draftFilmOf(new File(['<svg/>'], 'dessin.json', { type: 'application/json' }));
    const notAFilm = await draftFilmOf(stickerFilmFile([1, 2, 3]));
    expect(notJson.refusals).toEqual([{ reason: 'malformed', path: '' }]);
    expect(notJson.timing).toBeNull();
    expect(notAFilm.refusals.map((refusal) => refusal.reason)).toEqual(['malformed']);
  });

  test('un film trop lourd est refusé sans être lu', async () => {
    const limit = CREATOR_STICKER_FILM_BOUNDS.maxJsonBytes;
    const heavy = await draftFilmOf(new File([new Uint8Array(limit + 1)], 'lourd.json', { type: 'application/json' }));
    expect(heavy.refusals).toEqual([{ reason: 'too-heavy', path: '', found: limit + 1, limit }]);
  });

  test('ce que la loi refuse est dit avec son endroit', async () => {
    const wide = await draftFilmOf(stickerFilmFile(sampleStickerFilm({ w: 512, h: 512 })));
    expect(wide.refusals).toEqual([{ reason: 'frame', path: 'w', found: 512, limit: 240 }]);
  });

  test('chaque raison de refus a son libellé', () => {
    const keys = STICKER_FILM_REFUSAL_REASONS.map((reason) => filmRefusalKey({ reason }));
    expect(new Set(keys).size).toBe(STICKER_FILM_REFUSAL_REASONS.length);
    expect(keys.every((key) => key.startsWith('stickerPacks.film.refusal.'))).toBe(true);
  });

  test('un film fait de son sticker un cinématique, et part sous le nom que le manifeste lui donne', async () => {
    const film = await draftFilmOf(stickerFilmFile(sampleStickerFilm()));
    const animated = { ...(await item('a.png')), film };
    const draft: PackDraft = { name: 'Chats de Paris', description: 'Des chats', author: 'Studio Minou', items: [animated, await item('b.png'), await item('c.png')] };
    expect(kindOf(animated)).toBe('cinematic');
    expect(draftProblems(draft)).toEqual([]);
    expect(draftFilmRefusals(draft)).toEqual([]);
    const { manifest, files } = manifestOf(draft);
    expect(manifest.items.map((i) => [i.kind, i.asset, i.film])).toEqual([
      ['cinematic', 'a.png', 'a.json'],
      ['static', 'b.png', undefined],
      ['static', 'c.png', undefined],
    ]);
    expect(files.get('a.json')).toBe(film.file);
    expect([...files.keys()].sort()).toEqual(['a.json', 'a.png', 'b.png', 'c.png']);
  });

  test('un Instant ne porte pas de film : le problème est dit sur SON sticker', async () => {
    const film = await draftFilmOf(stickerFilmFile(sampleStickerFilm()));
    const instant = { ...(await item('c.png')), instant: true, zones: [defaultZone(0)], film };
    const draft: PackDraft = { name: 'Chats', description: 'Des chats', author: 'Minou', items: [await item('a.png'), await item('b.png'), instant] };
    const problems = draftProblems(draft);
    expect(problems.map((p) => [p.code, problemItem(p)])).toEqual([['film-forbidden', 2]]);
    expect(problems.map(problemKey)).toEqual(['stickerPacks.problem.filmForbidden']);
  });

  test('un film refusé bloque l’envoi, et dit sur quel sticker', async () => {
    const refused = await draftFilmOf(stickerFilmFile(sampleStickerFilm({ fr: 60 })));
    const draft: PackDraft = {
      name: 'Chats',
      description: 'Des chats',
      author: 'Minou',
      items: [await item('a.png'), { ...(await item('b.png')), film: refused }, await item('c.png')],
    };
    expect(draftProblems(draft)).toEqual([]);
    expect(draftFilmRefusals(draft).map(({ index, refusal }) => [index, refusal.reason])).toEqual([[1, 'rate']]);
  });
});

describe('le dessin d’un Instant', () => {
  const instant = { title: 'Bravo', zones: [defaultZone(0)] };

  test('écrit la valeur saisie, bornée à la longueur de sa zone, et le défaut sinon', () => {
    expect(packSlotsFor(instant, { texte: '  Joyeux anniversaire Léa  ' })).toEqual({ texte: 'Joyeux anniversa' });
    expect(packSlotsFor(instant, { texte: '   ', autre: 'x' })).toEqual({});
    const svg = renderInstantSvg(instant, { imageHref: 'https://x/y.png', slots: {}, uid: 'u1' });
    expect(svg).toContain('Ton texte');
    expect(svg).toContain('clip-path="url(#pk-u1-0)"');
  });

  test('un Instant neuf s’écrit à l’encre des stickers, au poids le plus gras, cerné du papier des stickers', () => {
    const zone = defaultZone(0);
    expect(zone).toMatchObject({ color: '#1c1941', weight: 'black' });
    const svg = renderInstantSvg(instant, { imageHref: 'a', slots: {}, uid: 'u4' });
    expect(svg).toContain('fill="#1c1941"');
    expect(svg).toContain('font-weight="900"');
    expect(svg).toContain('stroke="#ffffff"');
  });

  test('le texte écrit tient dans sa zone, à la taille que la mise en page a choisie', () => {
    const zone = defaultZone(0);
    const svg = renderInstantSvg(instant, { imageHref: 'a', slots: { texte: 'MMMMMMMMMMMMMMMM' }, uid: 'u2' });
    const size = Number(/font-size="(\d+)"/.exec(svg)?.[1]);
    const layout = fitStickerText('MMMMMMMMMMMMMMMM', zone);
    expect(size).toBe(layout?.fontSize ?? -1);
    expect(stickerTextWidth('MMMMMMMMMMMMMMMM', size, 'black')).toBeLessThanOrEqual(zone.box.width);
    expect(size * STICKER_LINE_HEIGHT).toBeLessThanOrEqual(zone.box.height);
  });

  test('échappe ce que l’utilisateur écrit', () => {
    expect(renderInstantSvg(instant, { imageHref: 'a', slots: { texte: '<b>&' }, uid: 'u3' })).toContain('&lt;b&gt;&amp;');
  });
});

describe('ce que la passerelle refuse à l’envoi', () => {
  test('un film refusé, le dépôt de films fermé et un envoi trop fréquent ont chacun leur phrase', () => {
    expect(submitRefusalKey('STICKER_PACK_FILM_REFUSED')).toBe('stickerPacks.submit.filmRefused');
    expect(submitRefusalKey('STICKER_PACK_FILMS_CLOSED')).toBe('stickerPacks.submit.filmsClosed');
    expect(submitRefusalKey('RATE_LIMITED')).toBe('stickerPacks.submit.rateLimited');
    expect(submitRefusalKey('STICKER_PACK_SLUG_TAKEN')).toBe('stickerPacks.submit.slugTaken');
  });

  test('un code inconnu, ou absent, garde la phrase générale', () => {
    expect(submitRefusalKey('AUTRE')).toBe('stickerPacks.submit.failed');
    expect(submitRefusalKey(undefined)).toBe('stickerPacks.submit.failed');
  });
});
