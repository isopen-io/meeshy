import { describe, expect, test } from 'bun:test';

import { PUBLICATION_STICKER_FILM_BOUNDS, judgeStickerFilm } from '@meeshy/shared/utils/sticker-film-format';

import { PUBLICATION_CANVAS, rescaleStickerFilm, type RescaleOutcome } from './rescale';

type Rec = Readonly<Record<string, unknown>>;
type Point = readonly [number, number];
type Affine = readonly [number, number, number, number, number, number];

const fixed = (k: unknown): Rec => ({ a: 0, k });
type GroupTransform = { readonly a: Point; readonly p: Point; readonly s: Point; readonly r: number; readonly sk?: number; readonly sa?: number };
const IDENTITY: GroupTransform = { a: [0, 0], p: [0, 0], s: [100, 100], r: 0 };
const still = (t: GroupTransform = IDENTITY): Rec => ({
  ty: 'tr',
  a: fixed(t.a),
  p: fixed(t.p),
  s: fixed(t.s),
  r: fixed(t.r),
  o: fixed(100),
  sk: fixed(t.sk ?? 0),
  sa: fixed(t.sa ?? 0),
});
const triangle: Rec = { ty: 'sh', ks: fixed({ c: true, v: [[0, 0], [40, 0], [20, 30]], i: [[0, 0], [-4, 2], [0, 0]], o: [[0, 0], [4, -2], [0, 0]] }) };
const fill: Rec = { ty: 'fl', c: fixed([1, 0, 0, 1]), o: fixed(100), r: 1 };
const stroke: Rec = { ty: 'st', c: fixed([1, 1, 1, 1]), o: fixed(100), w: fixed(6), lc: 2, lj: 2, ml: 4 };
const drawingOf = (group: GroupTransform): readonly Rec[] => [{ ty: 'gr', it: [triangle, fill, still(group)] }];
const outlineOf = (group: GroupTransform): readonly Rec[] => [{ ty: 'gr', it: [triangle, stroke, still(group)] }];

type LayerTransform = { readonly p: readonly number[]; readonly a: readonly number[]; readonly s: readonly number[]; readonly r: number };
const PLACED: LayerTransform = { p: [8, 8, 0], a: [0, 0, 0], s: [100, 100, 100], r: 0 };

const transformOf = (t: LayerTransform): Rec => ({ o: fixed(100), r: fixed(t.r), p: fixed(t.p), a: fixed(t.a), s: fixed(t.s) });

const control = (ty: number, nm: string, ix: number, v: number | readonly number[]): Rec => ({ ty, nm, ix, v: fixed(v) });
const SHADOW: Rec = {
  ty: 25,
  nm: 'Drop Shadow',
  np: 8,
  ix: 1,
  en: 1,
  ef: [
    control(2, 'Shadow Color', 1, [0.11, 0.098, 0.255, 1]),
    control(0, 'Opacity', 2, 66.3),
    control(0, 'Direction', 3, 180),
    control(0, 'Distance', 4, 2.2),
    control(0, 'Softness', 5, 9.6),
    control(7, 'Shadow Only', 6, 0),
  ],
};

const layer = (o: { readonly ind: number; readonly nm: string; readonly shapes: readonly Rec[]; readonly transform?: LayerTransform; readonly ef?: readonly Rec[] }): Rec => ({
  ddd: 0,
  ind: o.ind,
  ty: 4,
  nm: o.nm,
  sr: 1,
  ip: 0,
  op: 60,
  st: 0,
  bm: 0,
  ks: transformOf(o.transform ?? PLACED),
  shapes: o.shapes,
  ...(o.ef === undefined ? {} : { ef: o.ef }),
});

const film = (o: { readonly side?: number; readonly transform?: LayerTransform; readonly group?: GroupTransform; readonly markers?: readonly Rec[]; readonly op?: number } = {}): Rec => ({
  v: '5.12.0',
  fr: 30,
  ip: 0,
  op: o.op ?? 60,
  w: o.side ?? 240,
  h: o.side ?? 240,
  nm: 'cat.essai.coucou',
  ddd: 0,
  assets: [],
  layers: [
    layer({ ind: 1, nm: 'art', shapes: drawingOf(o.group ?? IDENTITY), ...(o.transform === undefined ? {} : { transform: o.transform }) }),
    layer({ ind: 2, nm: 'cut', shapes: outlineOf(o.group ?? IDENTITY), ef: [SHADOW], ...(o.transform === undefined ? {} : { transform: o.transform }) }),
  ],
  ...(o.markers === undefined ? {} : { markers: o.markers }),
});

const rescaled = (outcome: RescaleOutcome): Rec => {
  if (!outcome.ok) throw new Error(`${outcome.problem.path} : ${outcome.problem.reason}`);
  return outcome.film.animation;
};

const layersOf = (animation: Rec): readonly Rec[] => animation['layers'] as readonly Rec[];
const valueOf = (property: unknown): unknown => (property as Rec)['k'];
const ksOf = (layerRecord: Rec): Rec => layerRecord['ks'] as Rec;

const multiply = (m: Affine, n: Affine): Affine => [
  m[0] * n[0] + m[2] * n[1],
  m[1] * n[0] + m[3] * n[1],
  m[0] * n[2] + m[2] * n[3],
  m[1] * n[2] + m[3] * n[3],
  m[0] * n[4] + m[2] * n[5] + m[4],
  m[1] * n[4] + m[3] * n[5] + m[5],
];
const translation = (x: number, y: number): Affine => [1, 0, 0, 1, x, y];
const scaling = (x: number, y: number): Affine => [x, 0, 0, y, 0, 0];
const rotation = (degrees: number): Affine => {
  const angle = (degrees * Math.PI) / 180;
  return [Math.cos(angle), Math.sin(angle), -Math.sin(angle), Math.cos(angle), 0, 0];
};
const apply = (m: Affine, [x, y]: Point): Point => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];

/** La matrice d'un transform Lottie, fixe : translate(p) · rotate(r) · scale(s) · translate(−a). */
const matrixOf = (transform: Rec): Affine => {
  const [px, py] = valueOf(transform['p']) as readonly number[];
  const [ax, ay] = valueOf(transform['a']) as readonly number[];
  const [sx, sy] = valueOf(transform['s']) as readonly number[];
  const r = valueOf(transform['r']) as number;
  return [translation(px ?? 0, py ?? 0), rotation(r), scaling((sx ?? 100) / 100, (sy ?? 100) / 100), translation(-(ax ?? 0), -(ay ?? 0))].reduce(multiply);
};

const groupOf = (layerRecord: Rec): readonly Rec[] => ((layerRecord['shapes'] as readonly Rec[])[0] as Rec)['it'] as readonly Rec[];

/** Les sommets du tracé d'un calque, sur la toile : par son calque, puis par son groupe (le dernier élément d'un groupe est son transform). */
const placedVertices = (layerRecord: Rec): readonly Point[] => {
  const items = groupOf(layerRecord);
  const trace = valueOf((items[0] as Rec)['ks']) as { readonly v: readonly Point[] };
  const matrix = multiply(matrixOf(ksOf(layerRecord)), matrixOf(items[items.length - 1] as Rec));
  return trace.v.map((vertex) => apply(matrix, vertex));
};

/** Tous les transforms d'un calque, groupes compris, dans l'ordre : leurs échelles, rotations, biais et opacités. */
const transformsOf = (shapes: readonly unknown[]): readonly Rec[] =>
  shapes.flatMap((item) => {
    const record = item as Rec;
    if (record['ty'] === 'gr') return transformsOf(record['it'] as readonly unknown[]);
    return record['ty'] === 'tr' ? [record] : [];
  });
const unscaledOf = (transform: Rec): readonly unknown[] => ['s', 'r', 'o', 'sk', 'sa'].map((key) => transform[key]);

describe('la toile 512 d’un film de sticker — une transformation de ses données, jamais un retournage', () => {
  test('la toile passe à 512, et le facteur est celui du côté d’origine', () => {
    const scaleOf = (side: number): number => {
      const outcome = rescaleStickerFilm(film({ side }), { loopFrom: 0 });
      return outcome.ok ? outcome.film.scale : Number.NaN;
    };
    expect(PUBLICATION_CANVAS).toBe(512);
    expect(rescaled(rescaleStickerFilm(film({ side: 240 }), { loopFrom: 0 }))).toMatchObject({ w: 512, h: 512 });
    expect(scaleOf(240)).toBe(512 / 240);
    expect(scaleOf(216)).toBe(512 / 216);
    expect(scaleOf(229.8000030517578)).toBe(512 / 229.8000030517578);
  });

  test('chaque sommet tombe là où l’original le posait, agrandi : un calque et un groupe placés, tournés, ancrés et étirés', () => {
    const transform: LayerTransform = { p: [30, 41, 0], a: [5, -6, 0], s: [80, 120, 100], r: 15 };
    const group: GroupTransform = { a: [2, 1], p: [7, -3], s: [150, 90], r: 20 };
    const original = film({ side: 229.8000030517578, transform, group });
    const animation = rescaled(rescaleStickerFilm(original, { loopFrom: 0 }));
    const k = 512 / 229.8000030517578;
    for (const [index, before] of layersOf(original).entries()) {
      const after = placedVertices(layersOf(animation)[index] as Rec);
      for (const [vertex, [x, y]] of placedVertices(before).entries()) {
        expect(after[vertex]?.[0]).toBeCloseTo(x * k, 1);
        expect(after[vertex]?.[1]).toBeCloseTo(y * k, 1);
      }
    }
  });

  test('aucune échelle ne change et aucun transform ne s’ajoute : lottie-android lit l’ombre de la découpe à l’échelle des groupes', () => {
    const transform: LayerTransform = { p: [30, 41, 0], a: [5, -6, 0], s: [80, 120, 100], r: 15 };
    const group: GroupTransform = { a: [2, 1], p: [7, -3], s: [150, 90], r: 20, sk: 10, sa: 30 };
    const original = film({ side: 216, transform, group });
    const animation = rescaled(rescaleStickerFilm(original, { loopFrom: 0 }));
    for (const [index, before] of layersOf(original).entries()) {
      const after = layersOf(animation)[index] as Rec;
      const [kept, now] = [transformsOf(before['shapes'] as readonly unknown[]), transformsOf(after['shapes'] as readonly unknown[])];
      expect(now.map(unscaledOf)).toEqual(kept.map(unscaledOf));
      expect(groupOf(after).map((item) => item['ty'])).toEqual(groupOf(before).map((item) => item['ty']));
      expect(['s', 'r', 'o'].map((key) => ksOf(after)[key])).toEqual(['s', 'r', 'o'].map((key) => ksOf(before)[key]));
    }
  });

  test('un transform à la racine des formes d’un calque reste seul : ses longueurs s’agrandissent, son échelle reste', () => {
    const source = film({ side: 256 });
    const [art, cut] = layersOf(source);
    const rooted = { ...source, layers: [{ ...art, shapes: [triangle, fill, still({ a: [1, 2], p: [3, 4], s: [150, 150], r: 0 })] }, cut] };
    const [after] = layersOf(rescaled(rescaleStickerFilm(rooted, { loopFrom: 0 })));
    const shapes = (after as Rec)['shapes'] as readonly Rec[];
    expect(shapes.map((item) => item['ty'])).toEqual(['sh', 'fl', 'tr']);
    expect(shapes[2]).toEqual(still({ a: [2, 4], p: [6, 8], s: [150, 150], r: 0 }));
  });

  test('l’échelle et la rotation du calque restent : seules sa position et son ancre changent de toile', () => {
    const transform: LayerTransform = { p: [30, 41, 0], a: [5, -6, 0], s: [80, 120, 100], r: 15 };
    const [art] = layersOf(rescaled(rescaleStickerFilm(film({ side: 256, transform }), { loopFrom: 0 })));
    const ks = ksOf(art as Rec);
    expect(valueOf(ks['p'])).toEqual([60, 82, 0]);
    expect(valueOf(ks['a'])).toEqual([10, -12, 0]);
    expect(valueOf(ks['s'])).toEqual([80, 120, 100]);
    expect(valueOf(ks['r'])).toBe(15);
    expect(valueOf(ks['o'])).toBe(100);
  });

  test('une position animée est portée à l’échelle image clé par image clé, ses courbes gardées', () => {
    const moving = { a: 1, k: [{ t: 0, s: [10, 20, 0], o: { x: 0.3, y: 0 }, i: { x: 0.7, y: 1 } }, { t: 30, s: [40, -8, 0] }] };
    const source = film({ side: 256 });
    const [art, cut] = layersOf(source);
    const animated = { ...source, layers: [{ ...art, ks: { ...ksOf(art as Rec), p: moving } }, cut] };
    const [after] = layersOf(rescaled(rescaleStickerFilm(animated, { loopFrom: 0 })));
    expect(ksOf(after as Rec)['p']).toEqual({ a: 1, k: [{ t: 0, s: [20, 40, 0], o: { x: 0.3, y: 0 }, i: { x: 0.7, y: 1 } }, { t: 30, s: [80, -16, 0] }] });
  });

  test('l’ombre de la découpe garde son allure : distance et douceur à l’échelle, couleur, opacité et direction gardées', () => {
    const [, cut] = layersOf(rescaled(rescaleStickerFilm(film({ side: 256 }), { loopFrom: 0 })));
    const [shadow] = cut?.['ef'] as readonly Rec[];
    const controls = (shadow as Rec)['ef'] as readonly Rec[];
    expect(controls.map((entry) => [entry['nm'], valueOf(entry['v'])])).toEqual([
      ['Shadow Color', [0.11, 0.098, 0.255, 1]],
      ['Opacity', 66.3],
      ['Direction', 180],
      ['Distance', 4.4],
      ['Softness', 19.2],
      ['Shadow Only', 0],
    ]);
    expect({ ...(shadow as Rec), ef: [] }).toEqual({ ...SHADOW, ef: [] });
  });

  test('un film agrandi passe le juge de publication de S2 : toile 512, vocabulaire et bornes', () => {
    const animation = rescaled(rescaleStickerFilm(film({ side: 240, op: 90, markers: [{ cm: 'boucle', tm: 30, dr: 60 }] }), { loopFrom: 30 }));
    expect(judgeStickerFilm(animation, { packedBytes: 1, jsonBytes: 1 }, PUBLICATION_STICKER_FILM_BOUNDS)).toEqual([]);
  });

  test('le film d’origine n’est jamais modifié', () => {
    const source = film({ side: 240, markers: [{ cm: 'boucle', tm: 21, dr: 39 }] });
    const before = JSON.stringify(source);
    rescaleStickerFilm(source, { loopFrom: 21 });
    expect(JSON.stringify(source)).toBe(before);
  });

  test('l’ordre des clés du film est gardé : deux conversions du même film s’écrivent à l’identique', () => {
    const first = JSON.stringify(rescaled(rescaleStickerFilm(film({ side: 240 }), { loopFrom: 0 })));
    expect(JSON.stringify(rescaled(rescaleStickerFilm(film({ side: 240 }), { loopFrom: 0 })))).toBe(first);
    expect(Object.keys(JSON.parse(first) as Rec)).toEqual(['v', 'fr', 'ip', 'op', 'w', 'h', 'nm', 'ddd', 'assets', 'layers']);
  });
});

const dash = (n: 'd' | 'g' | 'o', v: number): Rec => ({ ty: 'dash', n, nm: n, v: fixed(v) });
const COLOURS: Rec = { p: 2, k: fixed([0, 1, 0, 0, 1, 0, 0, 1]) };
const EASE_OUT = { x: [0.3], y: [0] };
const EASE_IN = { x: [0.7], y: [1] };

/** Tout le vocabulaire qu'admet le juge, une fois chacun, ses longueurs multipliées par `k` — et elles seules. */
const vocabulary = (k: number): readonly Rec[] => [
  {
    ty: 'gr',
    it: [
      { ty: 'el', p: fixed([10 * k, 20 * k]), s: fixed([30 * k, 40 * k]) },
      { ty: 'rc', p: fixed([1 * k, 2 * k]), s: fixed([50 * k, 60 * k]), r: fixed(5 * k) },
      {
        ty: 'sh',
        ks: {
          a: 1,
          k: [
            { t: 0, s: [{ c: false, v: [[1 * k, 2 * k], [3 * k, 4 * k]], i: [[0, 0], [-1 * k, 1 * k]], o: [[1 * k, -1 * k], [0, 0]] }], o: EASE_OUT, i: EASE_IN },
            { t: 30, s: [{ c: false, v: [[5 * k, 6 * k], [7 * k, 8 * k]], i: [[0, 0], [-2 * k, 2 * k]], o: [[2 * k, -2 * k], [0, 0]] }] },
          ],
        },
      },
      { ty: 'tm', s: fixed(10), e: fixed(90), o: fixed(45), m: 1 },
      { ty: 'st', c: fixed([0, 0, 0, 1]), o: fixed(100), w: { a: 1, k: [{ t: 0, s: [3 * k], o: EASE_OUT, i: EASE_IN }, { t: 30, s: [5 * k] }] }, lc: 2, lj: 1, ml: 4, d: [dash('d', 4 * k), dash('g', 2 * k), dash('o', 1 * k)] },
      { ty: 'gf', o: fixed(100), r: 1, t: 2, s: fixed([0, 0]), e: fixed([10 * k, 5 * k]), g: COLOURS },
      { ty: 'gs', o: fixed(100), r: 1, t: 1, s: fixed([1 * k, 1 * k]), e: fixed([9 * k, 9 * k]), g: COLOURS, w: fixed(2 * k), lc: 1, lj: 1, ml: 4, d: [dash('d', 3 * k)] },
      still({ a: [1 * k, 1 * k], p: [2 * k, 2 * k], s: [110, 110], r: 5, sk: 10, sa: 30 }),
    ],
  },
];

const withArt = (shapes: readonly Rec[], side: number): Rec => {
  const source = film({ side });
  const [art, cut] = layersOf(source);
  return { ...source, layers: [{ ...art, shapes }, cut] };
};

describe('chaque longueur du vocabulaire s’agrandit dans le dessin même, et rien d’autre', () => {
  test('tracés et tangentes, ellipses, rectangles et leurs coins, traits et tirets, dégradés, transforms de groupe ; coupes, couleurs, courbes, échelles et biais gardés', () => {
    const [art] = layersOf(rescaled(rescaleStickerFilm(withArt(vocabulary(1), 256), { loopFrom: 0 })));
    expect((art as Rec)['shapes']).toEqual(vocabulary(2));
  });

  test('le film agrandi de tout le vocabulaire passe le juge de publication', () => {
    const animation = rescaled(rescaleStickerFilm(withArt(vocabulary(1), 256), { loopFrom: 0 }));
    expect(judgeStickerFilm(animation, { packedBytes: 1, jsonBytes: 1 }, PUBLICATION_STICKER_FILM_BOUNDS)).toEqual([]);
  });

  test('une longueur agrandie est arrondie au centième de pixel de la toile 512', () => {
    const animation = rescaled(rescaleStickerFilm(film({ side: 216 }), { loopFrom: 0 }));
    const [art, cut] = layersOf(animation);
    const trace = valueOf((groupOf(art as Rec)[0] as Rec)['ks']) as Rec;
    expect(trace['v']).toEqual([[0, 0], [94.81, 0], [47.41, 71.11]]);
    expect(trace['i']).toEqual([[0, 0], [-9.48, 4.74], [0, 0]]);
    expect(valueOf((groupOf(cut as Rec)[1] as Rec)['w'])).toBe(14.22);
    expect(valueOf(ksOf(art as Rec)['p'])).toEqual([18.96, 18.96, 0]);
    const [shadow] = (cut as Rec)['ef'] as readonly Rec[];
    const controls = (shadow as Rec)['ef'] as readonly Rec[];
    expect([valueOf(controls[3]?.['v']), valueOf(controls[4]?.['v'])]).toEqual([5.21, 22.76]);
  });
});

describe('la boucle d’un film devient le repère « loop » que lisent les lecteurs Lottie', () => {
  test('le repère « boucle » d’une fusion est renommé, au même instant et pour la même durée', () => {
    const animation = rescaled(rescaleStickerFilm(film({ op: 141, markers: [{ cm: 'boucle', tm: 21, dr: 120 }] }), { loopFrom: 21 }));
    expect(animation['markers']).toEqual([{ cm: 'loop', tm: 21, dr: 120 }]);
  });

  test('une entrée que l’index annonce sans repère reçoit le sien : la boucle court jusqu’à la fin du film', () => {
    const animation = rescaled(rescaleStickerFilm(film({ op: 141 }), { loopFrom: 21 }));
    expect(animation['markers']).toEqual([{ cm: 'loop', tm: 21, dr: 120 }]);
  });

  test('un film qui boucle en entier ne porte aucun repère, pas même une liste vide', () => {
    expect('markers' in rescaled(rescaleStickerFilm(film(), { loopFrom: 0 }))).toBe(false);
    expect('markers' in rescaled(rescaleStickerFilm(film({ markers: [] }), { loopFrom: 0 }))).toBe(false);
  });

  test('un repère qui contredit l’index est un problème, jamais une boucle inventée ou perdue', () => {
    const shifted = rescaleStickerFilm(film({ op: 141, markers: [{ cm: 'boucle', tm: 30, dr: 111 }] }), { loopFrom: 21 });
    const unknown = rescaleStickerFilm(film({ op: 141, markers: [{ cm: 'boucle', tm: 21, dr: 120 }] }), { loopFrom: 0 });
    const foreign = rescaleStickerFilm(film({ op: 141, markers: [{ cm: 'chapitre', tm: 21, dr: 120 }] }), { loopFrom: 21 });
    const outside = rescaleStickerFilm(film({ op: 60 }), { loopFrom: 60 });
    expect([shifted, unknown, foreign, outside].map((outcome) => (outcome.ok ? 'admis' : outcome.problem.path))).toEqual(['markers', 'markers', 'markers', 'markers']);
  });
});

describe('ce que la transformation ne sait pas agrandir, elle le dit', () => {
  test('une toile qui n’est pas carrée, vide ou illisible est un problème', () => {
    const wide = { ...film(), w: 240, h: 200 };
    const empty = { ...film(), w: 0, h: 0 };
    const unread = { ...film(), w: '240', h: 240 };
    expect([wide, empty, unread, null, []].map((source) => rescaleStickerFilm(source, { loopFrom: 0 })).map((outcome) => (outcome.ok ? 'admis' : outcome.problem.path))).toEqual(['h', 'w', 'w', '', '']);
  });

  test('ce que la transformation ne connaît pas passe tel quel : c’est le juge, seul, qui le refuse', () => {
    const source = film();
    const [art, cut] = layersOf(source);
    const masked = { ...source, layers: [{ ...art, masksProperties: [] }, cut] };
    const outcome = rescaleStickerFilm(masked, { loopFrom: 0 });
    expect(outcome.ok).toBe(true);
    const [after] = layersOf(rescaled(outcome));
    expect((after as Rec)['masksProperties']).toEqual([]);
    expect(judgeStickerFilm(rescaled(outcome), { packedBytes: 1, jsonBytes: 1 }, PUBLICATION_STICKER_FILM_BOUNDS).map((refusal) => refusal.reason)).toEqual(['unknown-key']);
  });
});
