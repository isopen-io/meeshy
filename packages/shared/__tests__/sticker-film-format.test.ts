import { describe, expect, it } from 'vitest';
import {
  CREATOR_STICKER_FILM_BOUNDS,
  PUBLICATION_STICKER_FILM_BOUNDS,
  STICKER_FILM_PUBLICATION_LOOP_MARKER,
  STICKER_FILM_REFUSAL_REASONS,
  judgeStickerFilm,
  stickerFilmTiming,
  unnamedStickerFilm,
  weighStickerFilm,
  type StickerFilmBounds,
  type StickerFilmRefusal,
} from '../utils/sticker-film-format';

type Json = Readonly<Record<string, unknown>>;

const fixed = (k: number | readonly number[]): Json => ({ a: 0, k });
const moving = (values: readonly (readonly number[])[]): Json => ({
  a: 1,
  k: values.map((s, index) =>
    index === values.length - 1 ? { t: index * 30, s } : { t: index * 30, s, o: { x: 0.33, y: 0 }, i: { x: 0.67, y: 1 } }
  ),
});
const still: Json = { ty: 'tr', a: fixed([0, 0]), p: fixed([0, 0]), s: fixed([100, 100]), r: fixed(0), o: fixed(100), sk: fixed(0), sa: fixed(0) };
const fill: Json = { ty: 'fl', c: fixed([1, 0.4, 0.2, 1]), o: fixed(100), r: 1 };
const stroke = (over: Json = {}): Json => ({ ty: 'st', c: fixed([0, 0, 0, 1]), o: fixed(100), w: fixed(4), lc: 2, lj: 2, ml: 4, ...over });
const outline = (points: number): Json => ({
  c: true,
  v: Array.from({ length: points }, (_, index) => [index, index]),
  i: Array.from({ length: points }, () => [0, 0]),
  o: Array.from({ length: points }, () => [0, 0]),
});
const group = (items: readonly Json[], transform: Json = still): Json => ({ ty: 'gr', it: [...items, transform] });
const disc: Json = group([{ ty: 'el', p: fixed([120, 120]), s: fixed([80, 80]) }, fill]);
const layer = (over: Json = {}): Json => ({
  ddd: 0,
  ind: 1,
  ty: 4,
  nm: 'art',
  sr: 1,
  ip: 0,
  op: 90,
  st: 0,
  bm: 0,
  ks: { o: fixed(100), r: fixed(0), p: fixed([0, 0, 0]), a: fixed([0, 0, 0]), s: fixed([100, 100, 100]) },
  shapes: [disc],
  ...over,
});
const film = (over: Json = {}): Json => ({ v: '5.12.0', fr: 30, ip: 0, op: 90, w: 240, h: 240, nm: 'essai', ddd: 0, assets: [], layers: [layer()], ...over });
const light = { packedBytes: 4_000, jsonBytes: 40_000 };
const shadow: Json = {
  ty: 25,
  nm: 'Drop Shadow',
  np: 8,
  ix: 1,
  en: 1,
  ef: [
    { ty: 2, nm: 'Shadow Color', ix: 1, v: fixed([0, 0, 0, 1]) },
    { ty: 0, nm: 'Opacity', ix: 2, v: fixed(64) },
    { ty: 0, nm: 'Direction', ix: 3, v: fixed(180) },
    { ty: 0, nm: 'Distance', ix: 4, v: fixed(2) },
    { ty: 0, nm: 'Softness', ix: 5, v: fixed(6) },
    { ty: 7, nm: 'Shadow Only', ix: 6, v: fixed(0) },
  ],
};
/** Les noms d'After Effects des six réglages de l'ombre, à leur rang : ceux que lottie-ios et lottie-android cherchent. */
const SHADOW_CONTROL_NAMES: readonly string[] = ['Shadow Color', 'Opacity', 'Direction', 'Distance', 'Softness', 'Shadow Only'];

const judge = (candidate: unknown, bounds?: StickerFilmBounds): readonly StickerFilmRefusal[] =>
  bounds === undefined ? judgeStickerFilm(candidate, light) : judgeStickerFilm(candidate, light, bounds);
const reasons = (candidate: unknown): readonly string[] => judge(candidate).map((refusal) => refusal.reason);
const withShapes = (shapes: readonly Json[]): Json => film({ layers: [layer({ shapes })] });

describe("le format ouvert d'un film de sticker : ce qu'il admet", () => {
  it('admet un film écrit dans le vocabulaire', () => {
    expect(judge(film())).toEqual([]);
  });

  it('admet une pièce animée par sa transformation et son opacité', () => {
    const swaying: Json = {
      ...still,
      p: moving([[0, 0], [12, -8], [0, 0]]),
      r: moving([[0], [14], [0]]),
      s: moving([[100, 100], [108, 96], [100, 100]]),
      o: moving([[100], [40], [100]]),
    };
    expect(judge(withShapes([group([{ ty: 'el', p: fixed([120, 120]), s: fixed([80, 80]) }, fill], swaying)]))).toEqual([]);
  });

  it('admet un trait qui se dessine, par ses tirets et par sa découpe', () => {
    const dashed = stroke({
      d: [
        { ty: 'dash', n: 'd', nm: 'dash', v: fixed(12) },
        { ty: 'dash', n: 'g', nm: 'gap', v: fixed(6) },
        { ty: 'dash', n: 'o', nm: 'offset', v: moving([[0], [18]]) },
      ],
    });
    const trim: Json = { ty: 'tm', s: fixed(0), e: moving([[0], [100]]), o: fixed(0), m: 1 };
    const path: Json = { ty: 'sh', ks: { a: 0, k: outline(4) } };
    expect(judge(withShapes([group([path, trim, dashed])]))).toEqual([]);
  });

  it("admet un tracé qui change de forme d'une image clé à l'autre", () => {
    const morphing: Json = { ty: 'sh', ks: { a: 1, k: [{ t: 0, s: [outline(4)], o: { x: 0.3, y: 0 }, i: { x: 0.7, y: 1 } }, { t: 60, s: [outline(4)] }] } };
    expect(judge(withShapes([group([morphing, fill])]))).toEqual([]);
  });

  it('admet les dégradés, en fond comme en trait', () => {
    const colours = { p: 2, k: fixed([0, 1, 0.2, 0.2, 1, 0.2, 0.4, 1]) };
    const gradientFill: Json = { ty: 'gf', o: fixed(100), r: 1, t: 1, s: fixed([0, 0]), e: fixed([240, 240]), g: colours };
    const gradientStroke: Json = { ty: 'gs', o: fixed(100), r: 1, t: 2, s: fixed([0, 0]), e: fixed([240, 240]), g: colours, w: fixed(3), lc: 2, lj: 2, ml: 4 };
    const box: Json = { ty: 'rc', p: fixed([120, 120]), s: fixed([100, 60]), r: fixed(12) };
    expect(judge(withShapes([group([box, gradientFill]), group([box, gradientStroke])]))).toEqual([]);
  });

  it("admet le calque de découpe et son ombre, la seule ombre que l'exporteur écrit", () => {
    expect(judge(film({ layers: [layer(), layer({ ind: 2, nm: 'cut', ef: [shadow] })] }))).toEqual([]);
  });

  it("admet une fusion : une entrée jouée une fois, puis la boucle que le repère « boucle » désigne", () => {
    const fusion = film({ op: 228, layers: [layer({ op: 228 })], markers: [{ cm: 'boucle', tm: 48, dr: 180 }] });
    expect(judge(fusion)).toEqual([]);
  });
});

describe("le format ouvert d'un film de sticker : ce qui exécute ou va chercher ailleurs", () => {
  it('refuse une expression, où que ce soit', () => {
    const scripted: Json = { ...still, r: { a: 0, k: 0, x: 'var $bm_rt = time * 360;' } };
    const refusals = judge(withShapes([group([fill], scripted)]));
    expect(refusals).toEqual([{ reason: 'expression', path: 'layers[0].shapes[0].it[1].r' }]);
  });

  it('refuse une ressource embarquée ou distante', () => {
    const refusals = judge(film({ assets: [{ id: 'image_0', w: 240, h: 240, u: 'https://ailleurs.example/', p: 'visage.png', e: 0 }] }));
    expect(refusals).toEqual([{ reason: 'external-asset', path: 'assets', found: 1 }]);
  });

  it.each([
    ['une précomposition', 0],
    ['un aplat', 1],
    ['une image', 2],
    ['un calque nul', 3],
    ['un texte', 5],
  ])("refuse %s : seul un calque de formes se dépose", (_label, ty) => {
    expect(judge(film({ layers: [layer({ ty })] }))).toEqual([{ reason: 'unknown-layer', path: 'layers[0].ty', found: ty }]);
  });

  it.each([['masksProperties'], ['tt'], ['td'], ['tm'], ['parent'], ['refId'], ['t']])(
    'refuse un calque qui porte « %s » : masque, cache, temps remappé, parenté, référence et texte sont hors du vocabulaire',
    (key) => {
      expect(judge(film({ layers: [layer({ [key]: 1 })] }))).toEqual([{ reason: 'unknown-key', path: `layers[0].${key}` }]);
    }
  );

  it.each([['rp'], ['mm'], ['sr'], ['rd'], ['pb'], ['zz'], ['op'], ['tw']])('refuse la forme « %s », que le vocabulaire ne connaît pas', (ty) => {
    expect(judge(withShapes([group([{ ty, c: fixed(3) }, fill])]))).toEqual([
      { reason: 'unknown-shape', path: 'layers[0].shapes[0].it[0].ty', found: ty },
    ]);
  });

  it("refuse tout effet qui n'est pas l'ombre de la découpe", () => {
    const blur: Json = { ty: 29, nm: 'Gaussian Blur', np: 5, ix: 1, en: 1, ef: [{ ty: 0, nm: 'Blurriness', ix: 1, v: fixed(12) }] };
    const padded: Json = { ...shadow, ef: [...(shadow.ef as readonly Json[]), { ty: 0, nm: 'Extra', ix: 7, v: fixed(1) }] };
    expect(reasons(film({ layers: [layer({ ef: [blur] })] }))).toEqual(['unknown-effect']);
    expect(reasons(film({ layers: [layer({ ef: [padded] })] }))).toEqual(['unknown-effect']);
    expect(judge(film({ layers: [layer({ ef: [shadow, shadow] })] }))).toEqual([{ reason: 'unknown-effect', path: 'layers[0].ef', found: 2 }]);
  });

  it('refuse une clé inconnue à la racine, dans une forme, dans une propriété et dans une image clé', () => {
    expect(judge(film({ fonts: { list: [] } }))).toEqual([{ reason: 'unknown-key', path: 'fonts' }]);
    expect(judge(withShapes([group([{ ...fill, bm: 3 }])]))).toEqual([{ reason: 'unknown-key', path: 'layers[0].shapes[0].it[0].bm' }]);
    expect(judge(withShapes([group([{ ...fill, o: { a: 0, k: 100, ix: 5 } }])]))).toEqual([
      { reason: 'unknown-key', path: 'layers[0].shapes[0].it[0].o.ix' },
    ]);
    const tangent: Json = { ...still, p: { a: 1, k: [{ t: 0, s: [0, 0], to: [4, 0], ti: [-4, 0] }, { t: 30, s: [8, 8] }] } };
    expect(reasons(withShapes([group([fill], tangent)]))).toEqual(['unknown-key', 'unknown-key']);
  });

  it("refuse le nom d'un groupe dans le film d'un créateur, l'admet quand les bornes nomment les groupes (#22816)", () => {
    const named = withShapes([{ ...disc, nm: 't:0' }]);
    expect(judge(named)).toEqual([{ reason: 'unknown-key', path: 'layers[0].shapes[0].nm' }]);
    const naming: StickerFilmBounds = { ...CREATOR_STICKER_FILM_BOUNDS, groupNames: true };
    expect(judge(named, naming)).toEqual([]);
    expect(judge(withShapes([{ ...disc, nm: 7 }]), naming)).toEqual([{ reason: 'malformed', path: 'layers[0].shapes[0].nm' }]);
    expect(judge(withShapes([{ ...disc, nm: 'x'.repeat(500) }]), naming)).toEqual([{ reason: 'malformed', path: 'layers[0].shapes[0].nm' }]);
  });
});

describe("le format ouvert d'un film de sticker : le cadre, la cadence, la durée, le poids", () => {
  it("refuse un film qui n'est pas au cadre, ou qui n'est pas carré", () => {
    expect(judge(film({ w: 512, h: 512 }))).toEqual([{ reason: 'frame', path: 'w', found: 512, limit: 240 }]);
    expect(reasons(film({ w: 240, h: 200 }))).toEqual(['frame']);
  });

  it('refuse une autre cadence que celle du catalogue', () => {
    expect(judge(film({ fr: 60 }))).toEqual([{ reason: 'rate', path: 'fr', found: 60, limit: 30 }]);
  });

  it('refuse une boucle de plus de six secondes', () => {
    expect(judge(film({ op: 181, layers: [layer({ op: 181 })] }))).toEqual([{ reason: 'too-long', path: 'op', found: 181, limit: 180 }]);
    expect(judge(film({ op: 180, layers: [layer({ op: 180 })] }))).toEqual([]);
  });

  it("refuse une entrée de plus de deux secondes, et une boucle trop longue derrière l'entrée", () => {
    expect(judge(film({ op: 200, markers: [{ cm: 'boucle', tm: 61, dr: 139 }] }))).toEqual([
      { reason: 'too-long', path: 'markers[0].tm', found: 61, limit: 60 },
    ]);
    expect(judge(film({ op: 241, markers: [{ cm: 'boucle', tm: 60, dr: 181 }] }))).toEqual([{ reason: 'too-long', path: 'op', found: 181, limit: 180 }]);
  });

  it("refuse un repère qui n'est pas « boucle », un repère hors du film et un second repère", () => {
    expect(judge(film({ markers: [{ cm: 'intro', tm: 10, dr: 20 }] }))).toEqual([{ reason: 'marker', path: 'markers[0].cm', found: 'intro' }]);
    expect(reasons(film({ markers: [{ cm: 'boucle', tm: 90, dr: 0 }] }))).toEqual(['marker']);
    expect(reasons(film({ markers: [{ cm: 'boucle', tm: 10.5, dr: 79.5 }] }))).toEqual(['marker']);
    expect(reasons(film({ markers: [{ cm: 'boucle', tm: 10, dr: 80 }, { cm: 'boucle', tm: 20, dr: 70 }] }))).toEqual(['marker']);
  });

  it('refuse un film trop lourd sans même le parcourir', () => {
    const hostile = film({ layers: 'pas un tableau', fonts: {} });
    expect(judgeStickerFilm(hostile, { packedBytes: 64 * 1024 + 1, jsonBytes: 1 })).toEqual([
      { reason: 'too-heavy', path: '', found: 64 * 1024 + 1, limit: 64 * 1024 },
    ]);
    expect(judgeStickerFilm(hostile, { packedBytes: 1, jsonBytes: 512 * 1024 + 1 })).toEqual([
      { reason: 'too-heavy', path: '', found: 512 * 1024 + 1, limit: 512 * 1024 },
    ]);
  });
});

describe("le format ouvert d'un film de sticker : la complexité et les nombres", () => {
  it('refuse trop de calques', () => {
    const layers = Array.from({ length: 5 }, (_, index) => layer({ ind: index + 1 }));
    expect(judge(film({ layers }))).toEqual([{ reason: 'too-complex', path: 'layers', found: 5, limit: 4 }]);
  });

  it("refuse un emboîtement trop profond, et s'arrête d'y descendre", () => {
    const nested = Array.from({ length: 40 }).reduce<Json>((inner) => group([inner]), disc);
    expect(judge(withShapes([nested]))).toEqual([
      { reason: 'too-complex', path: `layers[0].shapes[0]${'.it[0]'.repeat(12)}`, found: 13, limit: 12 },
    ]);
  });

  it("refuse trop de pièces, trop d'images clés, trop de points", () => {
    const tight: StickerFilmBounds = { ...CREATOR_STICKER_FILM_BOUNDS, maxItems: 6, maxKeyframes: 3, maxVertices: 10 };
    const crowded = withShapes([disc, disc, disc]);
    expect(judge(crowded, tight)).toEqual([{ reason: 'too-complex', path: 'layers', found: 12, limit: 6 }]);
    const busy = withShapes([group([fill], { ...still, r: moving([[0], [10], [20], [0]]) })]);
    expect(judge(busy, tight)).toEqual([{ reason: 'too-complex', path: 'layers', found: 4, limit: 3 }]);
    const detailed = withShapes([group([{ ty: 'sh', ks: { a: 0, k: outline(11) } }, fill])]);
    expect(judge(detailed, tight)).toEqual([{ reason: 'too-complex', path: 'layers', found: 11, limit: 10 }]);
  });

  it("compte les points d'un tracé animé à chaque image clé", () => {
    const tight: StickerFilmBounds = { ...CREATOR_STICKER_FILM_BOUNDS, maxVertices: 10 };
    const morphing: Json = { ty: 'sh', ks: { a: 1, k: [{ t: 0, s: [outline(6)] }, { t: 30, s: [outline(6)] }] } };
    expect(judge(withShapes([group([morphing, fill])]), tight)).toEqual([{ reason: 'too-complex', path: 'layers', found: 12, limit: 10 }]);
  });

  it("refuse un nombre qui n'en est pas un, ou qui sort de l'échelle d'un sticker", () => {
    const infinite = JSON.parse('{"a":0,"k":[1e999,0]}') as Json;
    expect(judge(withShapes([group([fill], { ...still, p: infinite })]))).toEqual([
      { reason: 'out-of-range', path: 'layers[0].shapes[0].it[1].p.k[0]' },
    ]);
    expect(reasons(withShapes([group([fill], { ...still, p: fixed([5_000, 0]) })]))).toEqual(['out-of-range']);
    expect(reasons(withShapes([group([{ ty: 'sh', ks: { a: 0, k: { ...outline(2), v: [[0, 0], [9_999, 0]] } } }, fill])]))).toEqual(['out-of-range']);
  });

  it('nomme le point fautif d’un tracé, parmi des points sains, sur chacun de ses trois tableaux', () => {
    const traced = (over: Json): Json => withShapes([group([{ ty: 'sh', ks: { a: 0, k: { ...outline(3), ...over } } }, fill])]);
    const at = (suffix: string): string => `layers[0].shapes[0].it[0].ks.k.${suffix}`;
    expect(judge(traced({ v: [[0, 0], [1, 1], [9_999, 2]] }))).toEqual([{ reason: 'out-of-range', path: at('v[2][0]') }]);
    expect(judge(traced({ i: [[0, 0], [0, 'x'], [0, 0]] }))).toEqual([{ reason: 'malformed', path: at('i[1][1]') }]);
    expect(judge(traced({ o: [[0, 0, 0], [0, 0], [0, 0]] }))).toEqual([{ reason: 'malformed', path: at('o[0]') }]);
    expect(judge(traced({ v: [[0, 0], null, [2, 2]], o: [[0, 0], [0, 0], [0, Number.NaN]] }))).toEqual([
      { reason: 'malformed', path: at('v[1]') },
      { reason: 'out-of-range', path: at('o[2][1]') },
    ]);
  });

  it('compte les sommets d’un tracé sain comme avant : un film entièrement sain ne coûte aucun refus', () => {
    const tight: StickerFilmBounds = { ...CREATOR_STICKER_FILM_BOUNDS, maxVertices: 5 };
    const traced = withShapes([group([{ ty: 'sh', ks: { a: 0, k: outline(6) } }, fill])]);
    expect(judge(traced)).toEqual([]);
    expect(judge(traced, tight)).toEqual([{ reason: 'too-complex', path: 'layers', found: 6, limit: 5 }]);
  });

  it.each<[string, unknown]>([
    ["le film n'est pas un objet", []],
    ["le film n'est rien", null],
    ['les calques ne sont pas un tableau', film({ layers: {} })],
    ['il n’y a aucun calque', film({ layers: [] })],
    ["un calque n'est pas un objet", film({ layers: ['art'] })],
    ['une propriété est sans valeur', withShapes([group([{ ...fill, o: { a: 0 } }])])],
    ["une propriété ne dit pas si elle est animée", withShapes([group([{ ...fill, o: { a: 2, k: 100 } }])])],
    ['une image clé est sans instant', withShapes([group([{ ...fill, o: { a: 1, k: [{ s: [100] }] } }])])],
    ['une animation est sans image clé', withShapes([group([{ ...fill, o: { a: 1, k: [] } }])])],
    ['un tracé a des tableaux de longueurs différentes', withShapes([group([{ ty: 'sh', ks: { a: 0, k: { ...outline(3), i: [[0, 0]] } } }, fill])])],
    ["un point n'est pas une paire", withShapes([group([{ ty: 'sh', ks: { a: 0, k: { ...outline(1), v: [[0, 0, 0]] } } }, fill])])],
    ['une valeur porte un tableau dans un tableau', withShapes([group([{ ...fill, c: fixed([[1, 0, 0, 1]] as unknown as number[]) }])])],
    ['une forme est sans une de ses propriétés', withShapes([group([{ ty: 'el', p: fixed([0, 0]) }, fill])])],
    ["une règle de remplissage n'est pas dans sa liste", withShapes([group([{ ...fill, r: 7 }])])],
    ['un nom est démesuré', film({ nm: 'x'.repeat(81) })],
    ['le film ne commence pas à zéro', film({ ip: 12 })],
    ["la durée n'est pas un nombre entier d'images", film({ op: 90.5 })],
    ['le film est en trois dimensions', film({ ddd: 1 })],
  ])('refuse comme malformé quand %s', (_label, candidate) => {
    const found = reasons(candidate);
    expect(found.length).toBeGreaterThan(0);
    expect(new Set(found)).toEqual(new Set(['malformed']));
  });

  it("borne la liste des refus : un film fautif partout n'en rend pas des milliers", () => {
    const faulty = withShapes(Array.from({ length: 400 }, () => group([{ ty: 'rp', c: fixed(3) }, { ...fill, bm: 3 }])));
    expect(judge(faulty)).toHaveLength(24);
  });

  it("ne lit que les propriétés que le film porte lui-même", () => {
    const inherited = Object.create({ layers: [layer()] }) as Json;
    expect(reasons(inherited).length).toBeGreaterThan(0);
  });
});

describe("le format ouvert d'un film de sticker : ses bornes sont des données", () => {
  it('juge le même film par des bornes différentes', () => {
    const legacy = film({ w: 220, h: 220 });
    expect(reasons(legacy)).toEqual(['frame']);
    expect(judge(legacy, { ...CREATOR_STICKER_FILM_BOUNDS, minSide: 200, maxSide: 300 })).toEqual([]);
  });

  it("donne à un créateur le cadre, la cadence et les durées de la spécification", () => {
    expect(CREATOR_STICKER_FILM_BOUNDS).toMatchObject({
      minSide: 240,
      maxSide: 240,
      rate: 30,
      maxLoopFrames: 180,
      maxEntranceFrames: 60,
      maxPackedBytes: 64 * 1024,
      maxJsonBytes: 512 * 1024,
    });
  });

  it('nomme chaque raison de refus, pour que chaque client la dise dans la langue du créateur', () => {
    expect([...STICKER_FILM_REFUSAL_REASONS].sort()).toEqual(
      [
        'expression',
        'external-asset',
        'frame',
        'malformed',
        'marker',
        'out-of-range',
        'rate',
        'too-complex',
        'too-heavy',
        'too-long',
        'unknown-effect',
        'unknown-key',
        'unknown-layer',
        'unknown-shape',
      ].sort()
    );
  });
});

describe("le format ouvert d'un film de sticker : sa durée et sa boucle", () => {
  it("dit la durée d'un film et l'image où sa boucle commence", () => {
    expect(stickerFilmTiming(film())).toEqual({ frames: 90, loopFrom: 0 });
    expect(stickerFilmTiming(film({ op: 228, markers: [{ cm: 'boucle', tm: 48, dr: 180 }] }))).toEqual({ frames: 228, loopFrom: 48 });
    expect(stickerFilmTiming(film({ markers: [] }))).toEqual({ frames: 90, loopFrom: 0 });
  });

  it("ne dit rien d'un film dont la durée ou le repère ne se lisent pas", () => {
    expect(stickerFilmTiming(film({ op: 0 }))).toBeNull();
    expect(stickerFilmTiming(film({ op: '90' }))).toBeNull();
    expect(stickerFilmTiming(film({ markers: [{ cm: 'intro', tm: 10, dr: 80 }] }))).toBeNull();
    expect(stickerFilmTiming(film({ markers: [{ cm: 'boucle', tm: 90, dr: 0 }] }))).toBeNull();
    expect(stickerFilmTiming(null)).toBeNull();
    expect(stickerFilmTiming([])).toBeNull();
  });
});

describe("le format ouvert d'un film de sticker : le profil de PUBLICATION, le même pour Meeshy et pour un tiers (#23143)", () => {
  const published = (over: Json = {}): Json => film({ w: 512, h: 512, ...over });
  const publish = (candidate: unknown, weight: { readonly packedBytes: number; readonly jsonBytes: number } = light): readonly StickerFilmRefusal[] =>
    judgeStickerFilm(candidate, weight, PUBLICATION_STICKER_FILM_BOUNDS);

  it('pose ses bornes : la toile de 512, 96 Ko empaquetés, 1 Mo déplié, une boucle de 240 images et le repère « loop »', () => {
    expect(PUBLICATION_STICKER_FILM_BOUNDS).toEqual({
      minSide: 512,
      maxSide: 512,
      rate: 30,
      maxLoopFrames: 240,
      maxEntranceFrames: 60,
      maxLayers: 4,
      maxItems: 1_500,
      maxKeyframes: 5_000,
      maxVertices: 36_000,
      maxDepth: 12,
      maxMagnitude: 4_096,
      maxPackedBytes: 96 * 1024,
      maxJsonBytes: 1024 * 1024,
      loopMarker: STICKER_FILM_PUBLICATION_LOOP_MARKER,
    });
    expect(STICKER_FILM_PUBLICATION_LOOP_MARKER).toBe('loop');
  });

  it('admet un film de 512 dans le vocabulaire, et refuse la toile 240 du profil créateur', () => {
    expect(publish(published())).toEqual([]);
    expect(publish(film())).toEqual([{ reason: 'frame', path: 'w', found: 240, limit: 512 }]);
  });

  it('refuse une expression et une image embarquée, comme au profil créateur', () => {
    const scripted = published({ layers: [layer({ ks: { ...layer().ks as Json, r: { a: 0, k: 0, x: 'time * 90' } } })] });
    expect(publish(scripted)).toEqual([{ reason: 'expression', path: 'layers[0].ks.r' }]);
    const embedded = published({ assets: [{ id: 'image_0', w: 512, h: 512, u: '', p: 'data:image/png;base64,iVBORw0KGgo=', e: 1 }] });
    expect(publish(embedded)).toEqual([{ reason: 'external-asset', path: 'assets', found: 1 }]);
  });

  it('lit la boucle au repère « loop », et refuse le repère « boucle » du profil créateur', () => {
    const looped = published({ op: 120, markers: [{ cm: 'loop', tm: 30, dr: 90 }] });
    expect(publish(looped)).toEqual([]);
    expect(stickerFilmTiming(looped, PUBLICATION_STICKER_FILM_BOUNDS)).toEqual({ frames: 120, loopFrom: 30 });
    const legacy = published({ op: 120, markers: [{ cm: 'boucle', tm: 30, dr: 90 }] });
    expect(publish(legacy)).toEqual([{ reason: 'marker', path: 'markers[0].cm', found: 'boucle' }]);
    expect(stickerFilmTiming(legacy, PUBLICATION_STICKER_FILM_BOUNDS)).toBeNull();
  });

  it('laisse au profil créateur son repère « boucle » : « loop » ne s’y lit pas', () => {
    const looped = film({ op: 120, markers: [{ cm: 'loop', tm: 30, dr: 90 }] });
    expect(judge(looped)).toEqual([{ reason: 'marker', path: 'markers[0].cm', found: 'loop' }]);
    expect(stickerFilmTiming(looped)).toBeNull();
    expect(stickerFilmTiming(film({ op: 120, markers: [{ cm: 'boucle', tm: 30, dr: 90 }] }))).toEqual({ frames: 120, loopFrom: 30 });
  });

  it('admet les huit secondes de boucle et les 1 Mo dépliés que les films de Mee atteignent, pas au-delà', () => {
    expect(publish(published({ op: 240 }))).toEqual([]);
    expect(publish(published({ op: 241 }))).toEqual([{ reason: 'too-long', path: 'op', found: 241, limit: 240 }]);
    expect(publish(published(), { packedBytes: 96 * 1024, jsonBytes: 1024 * 1024 })).toEqual([]);
    expect(publish(published(), { packedBytes: 96 * 1024 + 1, jsonBytes: 1 })).toEqual([
      { reason: 'too-heavy', path: '', found: 96 * 1024 + 1, limit: 96 * 1024 },
    ]);
  });

  it('pèse un film publié à son propre plafond', () => {
    expect(weighStickerFilm({ packedBytes: 96 * 1024, jsonBytes: 1 }, PUBLICATION_STICKER_FILM_BOUNDS)).toEqual([]);
    expect(weighStickerFilm({ packedBytes: 1, jsonBytes: 1024 * 1024 + 1 }, PUBLICATION_STICKER_FILM_BOUNDS)).toEqual([
      { reason: 'too-heavy', path: '', found: 1024 * 1024 + 1, limit: 1024 * 1024 },
    ]);
  });
});

describe("le format ouvert d'un film de sticker : ce qu'un lecteur ne saurait pas construire (#22860, audit)", () => {
  const gradient = (p: number, k: Json): Json => ({ ty: 'gf', o: fixed(100), r: 1, t: 1, s: fixed([0, 0]), e: fixed([100, 0]), g: { p, k } });
  const stops = (count: number, alphas = 0): readonly number[] => [
    ...Array.from({ length: count }, (_, index) => [index / Math.max(1, count - 1), 1, 0.5, 0]).flat(),
    ...Array.from({ length: alphas }, (_, index) => [index / Math.max(1, alphas - 1), 1]).flat(),
  ];
  const gradientReasons = (p: number, k: Json): readonly string[] => reasons(withShapes([group([{ ty: 'el', p: fixed([120, 120]), s: fixed([80, 80]) }, gradient(p, k)])]));

  it('admet un dégradé dont les nombres portent ses arrêts, avec ou sans arrêts de transparence', () => {
    expect(gradientReasons(3, fixed(stops(3)))).toEqual([]);
    expect(gradientReasons(3, fixed(stops(3, 2)))).toEqual([]);
    expect(gradientReasons(2, moving([stops(2), stops(2)]))).toEqual([]);
  });

  it("refuse un dégradé qui annonce plus d'arrêts que ses nombres n'en portent", () => {
    expect(gradientReasons(32, fixed([0]))).toEqual(['malformed']);
    expect(gradientReasons(3, fixed([0, 1, 1, 1]))).toEqual(['malformed']);
    expect(gradientReasons(3, fixed(0))).toEqual(['malformed']);
    expect(gradientReasons(2, moving([stops(2), stops(1)]))).toEqual(['malformed']);
  });

  it("refuse un dégradé dont les arrêts de transparence ne vont pas par paires", () => {
    expect(gradientReasons(2, fixed([...stops(2), 0.5]))).toEqual(['malformed']);
  });

  it('refuse une couleur qui n’a pas trois ou quatre composantes', () => {
    const coloured = (c: Json): readonly string[] => reasons(withShapes([group([{ ty: 'el', p: fixed([120, 120]), s: fixed([80, 80]) }, { ...fill, c }])]));
    expect(coloured(fixed([1, 0.4, 0.2]))).toEqual([]);
    expect(coloured(fixed(1))).toEqual(['malformed']);
    expect(coloured(fixed([1, 0.4]))).toEqual(['malformed']);
    expect(coloured(fixed(Array.from({ length: 256 }, () => 0)))).toEqual(['malformed']);
    expect(reasons(withShapes([group([{ ty: 'el', p: fixed([120, 120]), s: fixed([80, 80]) }, stroke({ c: fixed([0, 0]) })])]))).toEqual(['malformed']);
  });

  it('refuse des images clés qui ne se suivent pas dans le temps', () => {
    const keyed = (times: readonly number[]): Json => ({ ...still, r: { a: 1, k: times.map((t) => ({ t, s: [0] })) } });
    const timed = (times: readonly number[]): readonly string[] => reasons(withShapes([group([{ ty: 'el', p: fixed([120, 120]), s: fixed([80, 80]) }, fill], keyed(times))]));
    expect(timed([0, 30, 60])).toEqual([]);
    expect(timed([0, 30, 30])).toEqual(['malformed']);
    expect(timed([30, 0])).toEqual(['malformed']);
  });

  it("n'admet pour version que celle d'un Lottie, en chiffres", () => {
    expect(reasons(film({ v: '5.12.0' }))).toEqual([]);
    expect(reasons(film({ v: '5.7' }))).toEqual([]);
    expect(['', 'x', '5', '5.12.0-beta', ' 5.12.0'].map((v) => reasons(film({ v })))).toEqual([['malformed'], ['malformed'], ['malformed'], ['malformed'], ['malformed']]);
  });

  it("ne recopie pas en entier le nom d'une clé inconnue dans son refus", () => {
    const [refusal] = judge({ ...film(), ['k'.repeat(5_000)]: 1 });
    expect(refusal?.reason).toBe('unknown-key');
    expect(refusal?.path.length).toBeLessThanOrEqual(80);
  });
});

describe("le format ouvert d'un film de sticker : son poids se juge seul, sa forme gardée ne porte aucun texte libre", () => {
  it('pèse un film sans le parcourir', () => {
    expect(weighStickerFilm({ packedBytes: 1, jsonBytes: 1 })).toEqual([]);
    expect(weighStickerFilm({ packedBytes: CREATOR_STICKER_FILM_BOUNDS.maxPackedBytes + 1, jsonBytes: 1 })).toEqual([
      { reason: 'too-heavy', path: '', found: CREATOR_STICKER_FILM_BOUNDS.maxPackedBytes + 1, limit: CREATOR_STICKER_FILM_BOUNDS.maxPackedBytes },
    ]);
  });

  it('vide tout autre nom du film gardé, et lui donne celui de son sticker', () => {
    const named = film({
      nm: 'un texte que personne ne relit',
      layers: [layer({ nm: 'calque bavard', ef: [shadow], shapes: [group([{ ty: 'el', p: fixed([120, 120]), s: fixed([80, 80]) }, stroke({ d: [{ ty: 'dash', n: 'd', nm: 'tiret bavard', v: fixed(4) }] })])] })],
    });
    expect(judge(named)).toEqual([]);
    const kept = unnamedStickerFilm(named, 'dodo');
    const names = JSON.stringify(kept).match(/"nm":"[^"]*"/g) ?? [];
    expect(names.length).toBeGreaterThan(8);
    expect([...new Set(names)].sort()).toEqual(['', 'dodo', ...SHADOW_CONTROL_NAMES].map((name) => `"nm":"${name}"`).sort());
    expect(kept).toMatchObject({ nm: 'dodo', v: '5.12.0', op: 90 });
    expect(judge(kept)).toEqual([]);
  });

  it("écrit à chaque réglage de l'ombre le nom canonique de son rang : lottie-ios et lottie-android le cherchent par ce nom, lottie-web par son rang (#23238)", () => {
    const controls = shadow.ef as readonly Json[];
    const named = (names: readonly string[]): Json => ({ ...shadow, ef: controls.map((control, index) => ({ ...control, nm: names[index] })) });
    const cut = (effect: Json, names: { readonly film: string; readonly art: string; readonly cut: string }): Json =>
      film({ nm: names.film, layers: [layer({ nm: names.art }), layer({ ind: 2, nm: names.cut, ef: [effect] })] });
    const kept = cut({ ...named(SHADOW_CONTROL_NAMES), nm: '' }, { film: 'dodo', art: '', cut: '' });
    const bavard = cut({ ...named(['', 'Opacité', 'x'.repeat(80), 'Softness', 'Distance', 'rien']), nm: 'Ombre portée' }, { film: 'essai', art: 'art', cut: 'cut' });
    expect(judge(bavard)).toEqual([]);
    expect(JSON.stringify(unnamedStickerFilm(bavard, 'dodo'))).toBe(JSON.stringify(kept));
    expect(JSON.stringify(unnamedStickerFilm(cut(shadow, { film: 'essai', art: 'art', cut: 'cut' }), 'dodo'))).toBe(JSON.stringify(kept));
  });

  it('ne touche à rien d’autre que les noms : les nombres et les tracés sont les mêmes', () => {
    const drawn = withShapes([group([{ ty: 'sh', ks: fixed(outline(40) as unknown as readonly number[]) }, fill])]);
    const strip = (value: unknown): string => JSON.stringify(value).replace(/"nm":"[^"]*"/g, '"nm":""');
    expect(strip(unnamedStickerFilm(drawn, 'essai'))).toBe(strip(drawn));
  });
});
