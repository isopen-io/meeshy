import { describe, expect, test } from 'bun:test';
import { createHash } from 'node:crypto';

import { strToU8, zipSync } from 'fflate';

import { PUBLICATION_STICKER_FILM_BOUNDS } from '@meeshy/shared/utils/sticker-film-format';
import { STICKER_ASSET_FILM_ID, packPublishedStickerFilm } from '@meeshy/shared/utils/sticker-film-package';

import { packDotLottie } from '../sticker-lottie/dotlottie';
import { judgePackedFilm, openPackedFilm } from '../sticker-lottie/film-format';
import { filmDigest } from '../sticker-lottie/film-index';
import { conversionReport, convertLegacyFilm, type FilmConversion } from './convert';
import type { LegacyFilm } from './sources';

type Rec = Readonly<Record<string, unknown>>;

const fixed = (k: unknown): Rec => ({ a: 0, k });
const still: Rec = { ty: 'tr', a: fixed([0, 0]), p: fixed([0, 0]), s: fixed([100, 100]), r: fixed(0), o: fixed(100), sk: fixed(0), sa: fixed(0) };
const path = (points: readonly (readonly [number, number])[]): Rec => ({
  ty: 'sh',
  ks: fixed({ c: true, v: points, i: points.map(() => [0, 0]), o: points.map(() => [0, 0]) }),
});

const film = (o: { readonly points?: readonly (readonly [number, number])[]; readonly shape?: Rec; readonly op?: number; readonly markers?: readonly Rec[]; readonly effects?: readonly Rec[] } = {}): Rec => ({
  v: '5.12.0',
  fr: 30,
  ip: 0,
  op: o.op ?? 60,
  w: 240,
  h: 240,
  nm: 'animes.essai',
  ddd: 0,
  assets: [],
  layers: [
    {
      ddd: 0,
      ind: 1,
      ty: 4,
      nm: 'art',
      sr: 1,
      ip: 0,
      op: o.op ?? 60,
      st: 0,
      bm: 0,
      ks: { o: fixed(100), r: fixed(0), p: fixed([0, 0, 0]), a: fixed([0, 0, 0]), s: fixed([100, 100, 100]) },
      shapes: [{ ty: 'gr', it: [o.shape ?? path(o.points ?? [[0, 0], [40, 0], [20, 30]]), { ty: 'fl', c: fixed([1, 0, 0, 1]), o: fixed(100), r: 1 }, still] }],
      ...(o.effects === undefined ? {} : { ef: o.effects }),
    },
  ],
  ...(o.markers === undefined ? {} : { markers: o.markers }),
});

/** L'ombre de la découpe, telle que l'exporteur l'écrit : six réglages, que lottie-ios et lottie-android cherchent par leur nom. */
const SHADOW_CONTROLS: readonly (readonly [number, string, unknown])[] = [
  [2, 'Shadow Color', [0.11, 0.098, 0.255, 1]],
  [0, 'Opacity', 63.75],
  [0, 'Direction', 180],
  [0, 'Distance', 5.59],
  [0, 'Softness', 22.34],
  [7, 'Shadow Only', 0],
];
const shadow: Rec = { ty: 25, nm: 'Drop Shadow', np: 8, ix: 1, en: 1, ef: SHADOW_CONTROLS.map(([ty, nm, k], index) => ({ ty, nm, ix: index + 1, v: fixed(k) })) };

/** Des coordonnées que le zip ne sait pas ramasser, tirées d'un seul flux. */
const noise = (count: number): readonly (readonly [number, number])[] => {
  let state = 23144;
  const next = (): number => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return ((state >>> 0) / 4294967296) * 200;
  };
  return Array.from({ length: count }, () => [next(), next()] as const);
};

/** Un tracé qui pèse, par construction, plus que la borne une fois agrandi et arrondi au centième : ses sommets ET ses tangentes sont du bruit. */
const heavyPath = (vertices: number): Rec => {
  const stream = noise(vertices * 3);
  return { ty: 'sh', ks: fixed({ c: true, v: stream.slice(0, vertices), i: stream.slice(vertices, vertices * 2), o: stream.slice(vertices * 2) }) };
};

const legacy = (o: Partial<LegacyFilm> = {}): LegacyFilm => ({ identity: 'cat.animes.essai', lang: '*', path: '/catalogue/films/animes/essai.lottie', loopFrom: 0, digest: null, ...o });

const written = (conversion: FilmConversion): Extract<FilmConversion, { readonly ok: true }> => {
  if (!conversion.ok) throw new Error(conversion.problems.map((p) => `${p.reason} ${p.path}`).join(' ; '));
  return conversion;
};

describe('la conversion d’un film hérité en actif publié', () => {
  test('un film sain devient un actif de la toile 512, adressé par son empreinte, que le juge de publication admet', () => {
    const source = packDotLottie({ id: 'animes.essai', animation: film() });
    const { asset, packed, source: digest } = written(convertLegacyFilm(legacy(), source));
    const sha256 = createHash('sha256').update(packed).digest('hex');
    expect(asset).toEqual({ src: `${sha256.slice(0, 16)}.lottie`, sha256, bytes: packed.length });
    expect(digest).toBe(filmDigest(source));
    expect(judgePackedFilm(packed, PUBLICATION_STICKER_FILM_BOUNDS)).toEqual([]);
    expect(openPackedFilm(packed)?.animation).toMatchObject({ w: 512, h: 512, nm: STICKER_ASSET_FILM_ID });
  });

  test('l’actif est la forme qu’écrit le portail des actifs pour un tiers : son film, réempaqueté par l’écrivain partagé, redonne ses octets (#23144)', () => {
    const source = packDotLottie({ id: 'animes.essai', animation: film({ effects: [shadow] }) });
    const { packed } = written(convertLegacyFilm(legacy(), source));
    expect(Buffer.from(packPublishedStickerFilm(openPackedFilm(packed)?.animation)).equals(Buffer.from(packed))).toBe(true);
  });

  test('l’ombre de la découpe garde le nom de ses six réglages, que lottie-ios et lottie-android lisent ; tout autre nom se vide', () => {
    const source = packDotLottie({ id: 'animes.essai', animation: film({ effects: [shadow] }) });
    const [layer] = (openPackedFilm(written(convertLegacyFilm(legacy(), source)).packed)?.animation as { readonly layers: readonly Rec[] }).layers;
    const [effect] = layer?.['ef'] as readonly Rec[];
    expect(layer?.['nm']).toBe('');
    expect(effect?.['nm']).toBe('');
    expect((effect?.['ef'] as readonly Rec[]).map((control) => control['nm'])).toEqual(SHADOW_CONTROLS.map(([, nm]) => nm));
  });

  test('la boucle de l’index devient le repère « loop » de l’actif', () => {
    const source = packDotLottie({ id: 'animes.duo', animation: film({ op: 141, markers: [{ cm: 'boucle', tm: 21, dr: 120 }] }) });
    const { packed } = written(convertLegacyFilm(legacy({ loopFrom: 21 }), source));
    expect((openPackedFilm(packed)?.animation as Rec)['markers']).toEqual([{ cm: 'loop', tm: 21, dr: 120 }]);
  });

  test('rejouer la conversion donne les mêmes octets', () => {
    const source = packDotLottie({ id: 'animes.essai', animation: film() });
    expect(Buffer.from(written(convertLegacyFilm(legacy(), source)).packed).equals(Buffer.from(written(convertLegacyFilm(legacy(), source)).packed))).toBe(true);
  });

  test('un film qui n’est pas celui que l’index annonce n’est pas converti', () => {
    const source = packDotLottie({ id: 'animes.essai', animation: film() });
    const conversion = convertLegacyFilm(legacy({ digest: '0000000000000000' }), source);
    expect(conversion.ok ? [] : conversion.problems).toEqual([{ reason: 'source', path: '', found: filmDigest(source), expected: '0000000000000000' }]);
  });

  test('un paquet illisible ou un film que la toile ne sait pas agrandir est un problème avec son chemin', () => {
    const garbage = convertLegacyFilm(legacy(), new Uint8Array([1, 2, 3, 4]));
    expect(garbage.ok ? [] : garbage.problems).toEqual([{ reason: 'malformed', path: '' }]);
    const notJson = convertLegacyFilm(legacy(), zipSync({ 'manifest.json': strToU8('{}'), 'animations/a.json': strToU8('{') }));
    expect(notJson.ok ? [] : notJson.problems).toEqual([{ reason: 'malformed', path: '' }]);
    const unreadable = convertLegacyFilm(legacy(), packDotLottie({ id: 'x', animation: { ...film(), h: 200 } }));
    expect(unreadable.ok ? [] : unreadable.problems).toEqual([{ reason: 'rescale', path: 'h', found: 'toile non carrée' }]);
  });
});

describe('les noms de groupe du tournage d’un Instant du catalogue sortent à la conversion (#22816, #23796)', () => {
  const named = (nm: string, points: readonly (readonly [number, number])[]): Rec => ({ ty: 'gr', nm, it: [path(points), { ty: 'fl', c: fixed([0, 0, 1, 1]), o: fixed(100), r: 1 }, still] });
  const pieces = (packed: Uint8Array): readonly unknown[] => {
    const animation = openPackedFilm(packed)?.animation as { readonly layers: readonly { readonly shapes: readonly Rec[] }[] };
    const walk = (items: readonly Rec[]): readonly unknown[] =>
      items.flatMap((item) => (item['ty'] === 'gr' ? walk(item['it'] as readonly Rec[]) : item['ty'] === 'sh' ? [(item['ks'] as Rec)['k']] : []));
    return animation.layers.flatMap((layer) => walk(layer.shapes));
  };
  const instant = (): Rec => {
    const base = film();
    const [layer] = base['layers'] as readonly Rec[];
    const [art] = (layer?.['shapes'] as readonly Rec[]) ?? [];
    const text = named('t:0', [[10, 10], [30, 10], [20, 20]]);
    const gauge = named('f:0', [[50, 50], [70, 50], [60, 60]]);
    const nested = { ty: 'gr', it: [named('t:1', [[90, 90], [110, 90], [100, 100]]), still] };
    const cut = { ...layer, ind: 2, nm: 'cut', shapes: [named('t:0', [[12, 12], [32, 12], [22, 22]])] };
    return { ...base, layers: [{ ...layer, shapes: [text, gauge, nested, art] }, cut] };
  };

  const groupNames = (packed: Uint8Array): readonly string[] => {
    const animation = openPackedFilm(packed)?.animation as { readonly layers: readonly { readonly shapes: readonly Rec[] }[] };
    const walk = (items: readonly Rec[]): readonly string[] =>
      items.flatMap((item) => (item['ty'] === 'gr' ? [...('nm' in item ? [String(item['nm'])] : []), ...walk(item['it'] as readonly Rec[])] : []));
    return animation.layers.flatMap((layer) => walk(layer.shapes));
  };

  test('les groupes nommés par le tournage (`t:<i>`, `f:<i>`) perdent leur nom, à toute profondeur, et tout le dessin reste', () => {
    const source = packDotLottie({ id: 'instants.essai', animation: instant() });
    const packed = written(convertLegacyFilm(legacy(), source)).packed;
    expect(pieces(packed)).toHaveLength(5);
    expect(groupNames(packed)).toEqual([]);
  });

  test('le film converti passe le juge de publication, qui n’admet aucun nom de groupe', () => {
    const source = packDotLottie({ id: 'instants.essai', animation: instant() });
    expect(convertLegacyFilm(legacy(), source).ok).toBe(true);
  });
});

describe('un film au-delà de 96 Ko donne un rapport chiffré, jamais une coupe silencieuse', () => {
  const heavy = packDotLottie({ id: 'animes.lourd', animation: film({ shape: heavyPath(9000) }) });
  const refused = convertLegacyFilm(legacy({ identity: 'cat.animes.lourd' }), heavy);

  test('le film est refusé par le juge de publication, avec son poids et sa borne', () => {
    expect(refused.ok).toBe(false);
    const [problem] = refused.ok ? [] : refused.problems;
    expect(problem).toMatchObject({ reason: 'too-heavy', limit: 96 * 1024 });
    expect(Number(problem?.found)).toBeGreaterThan(96 * 1024);
  });

  test('le rapport nomme le film, sa langue, son poids et la borne, et compte chaque refus', () => {
    const fine = convertLegacyFilm(legacy(), packDotLottie({ id: 'animes.essai', animation: film() }));
    const report = conversionReport([fine, refused]);
    const found = refused.ok ? 0 : Number(refused.problems[0]?.found);
    expect(report.written).toBe(1);
    expect(report.refused).toBe(1);
    expect(report.lines).toEqual([`cat.animes.lourd [*] : too-heavy — ${found} o > 98304 o (96 Ko), ${(found / 1024).toFixed(1)} Ko`]);
  });
});
