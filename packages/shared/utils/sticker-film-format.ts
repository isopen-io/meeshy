/**
 * LE FORMAT OUVERT D'UN FILM DE STICKER (#22860).
 *
 * Un sticker animé voyage en film : un Lottie vectoriel que chaque client joue.
 * Ceux du catalogue sont écrits par l'exporteur de Meeshy
 * (`apps/web/scripts/sticker-lottie/`), qui MESURE le dessin image par image.
 * Ouvrir le dépôt aux créateurs, c'est accepter un film venu de n'importe qui :
 * cette loi dit ce qu'il a le droit de contenir.
 *
 * ## Le vocabulaire est celui de l'exporteur, et rien d'autre
 *
 * Un film admis ne porte que ce que l'exporteur écrit : des calques de formes,
 * des groupes, des tracés, des ellipses, des rectangles, des fonds, des traits
 * et leurs tirets, des dégradés, la découpe d'un trait, des transformations,
 * et l'ombre de la découpe. C'est une liste BLANCHE : une clé, une forme, un
 * calque ou un effet qui n'y est pas est refusé, avec sa raison et son chemin.
 * Ce qui exécute (une expression) et ce qui va chercher ailleurs (une image,
 * une police, une précomposition) n'y sont pas, donc ne passent pas.
 *
 * ## Ses bornes sont des données, mesurées sur le catalogue
 *
 * Les 2 020 films du catalogue, mesurés le jour de cette loi : 2 calques au
 * plus, 1 286 pièces, 2 043 images clés, 32 252 points, 8 niveaux, une
 * coordonnée de 1 229 au plus, 44 Ko empaquetés au 99e centile. Les bornes
 * d'un créateur (`CREATOR_STICKER_FILM_BOUNDS`) en découlent : le cadre de
 * 240, 30 images par seconde, une boucle de six secondes au plus, une entrée
 * de deux secondes au plus devant la boucle d'une fusion.
 *
 * ## Deux profils : celui du créateur, et celui de la PUBLICATION (#23143)
 *
 * Un sticker publié voyage dans un pack, en `.lottie` sur une toile de 512
 * (décision #23141, § 3). Le profil de publication
 * (`PUBLICATION_STICKER_FILM_BOUNDS`) est le même pour Meeshy et pour un tiers :
 * un pack Meeshy n'a aucun pouvoir qu'un tiers n'a pas. Ses bornes sont
 * celles que tiennent les films de Meeshy, mesurés le 2026-12-10 une fois
 * remis à l'échelle 512 par la transformation de leur calque : des boucles de
 * huit secondes (les Instants de Mee), 4 666 images clés, 1 Mo déplié. Sa
 * boucle s'ouvre au repère `loop`, le nom que lisent les lecteurs Lottie ;
 * quatre duos portent encore « boucle », et leur conversion le renomme
 * (#23203). Le profil du créateur, toile 240 et repère « boucle », reste
 * celui du dépôt tant que l'outil de dépôt n'écrit pas la toile 512.
 *
 * ## Ce que cette loi ne juge pas
 *
 * - **Le cadre DESSINÉ.** Qu'aucune pièce ne sorte du cadre pendant le
 *   mouvement se mesure en jouant le film : c'est l'outil de dépôt qui le
 *   fait, dans le navigateur du créateur, et la relecture du pack qui le voit.
 * - **Le paquet.** Le `.lottie` est un zip ; l'ouvrir sans se faire piéger
 *   est l'affaire de celui qui le reçoit. La loi juge le film déjà lu, et son
 *   poids lui est remis : un film trop lourd est refusé sans être parcouru.
 *
 * Le travail est borné pour une entrée hostile : chaque nœud est visité une
 * fois, l'emboîtement s'arrête à sa borne, et la liste des refus est plafonnée.
 */

export type StickerFilmBounds = {
  readonly minSide: number;
  readonly maxSide: number;
  readonly rate: number;
  readonly maxLoopFrames: number;
  readonly maxEntranceFrames: number;
  readonly maxLayers: number;
  readonly maxItems: number;
  readonly maxKeyframes: number;
  readonly maxVertices: number;
  readonly maxDepth: number;
  readonly maxMagnitude: number;
  readonly maxPackedBytes: number;
  readonly maxJsonBytes: number;
  /** Le nom du seul repère admis, celui qui sépare l'entrée d'une fusion de sa boucle. */
  readonly loopMarker: string;
  /**
   * Un groupe peut-il porter un NOM (`nm`) ? Le catalogue nomme les groupes
   * qu'un client réécrit (`t:<i>` pour le tracé d'un champ d'Instant, #22816) ;
   * un créateur n'a aucun nom à donner, et son film n'en porte pas.
   */
  readonly groupNames?: boolean;
};

/** Le repère qui sépare l'entrée d'une fusion de sa boucle, au profil du créateur. */
export const STICKER_FILM_LOOP_MARKER = 'boucle';

/** Le même repère, au profil de publication : le nom que lisent les lecteurs Lottie. */
export const STICKER_FILM_PUBLICATION_LOOP_MARKER = 'loop';

export const CREATOR_STICKER_FILM_BOUNDS: StickerFilmBounds = {
  minSide: 240,
  maxSide: 240,
  rate: 30,
  maxLoopFrames: 180,
  maxEntranceFrames: 60,
  maxLayers: 4,
  maxItems: 1_500,
  maxKeyframes: 2_500,
  maxVertices: 36_000,
  maxDepth: 12,
  maxMagnitude: 4_096,
  maxPackedBytes: 64 * 1024,
  maxJsonBytes: 512 * 1024,
  loopMarker: STICKER_FILM_LOOP_MARKER,
};

/** Le profil d'un film PUBLIÉ dans un pack (#23143) : la toile 512 et 96 Ko, pour Meeshy comme pour un tiers. */
export const PUBLICATION_STICKER_FILM_BOUNDS: StickerFilmBounds = {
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
};

/**
 * Le poids de TOUS les films d'une proposition, en JSON déposé. Juger un film
 * coûte du calcul à la passerelle : une proposition n'en apporte pas plus que
 * cent vingt films de deux cents kilo-octets.
 */
export const CREATOR_PACK_FILMS_MAX_JSON_BYTES = 24 * 1024 * 1024;

export const STICKER_FILM_REFUSAL_REASONS = [
  'malformed',
  'unknown-key',
  'unknown-layer',
  'unknown-shape',
  'unknown-effect',
  'expression',
  'external-asset',
  'frame',
  'rate',
  'too-long',
  'too-heavy',
  'too-complex',
  'out-of-range',
  'marker',
] as const;

export type StickerFilmRefusalReason = (typeof STICKER_FILM_REFUSAL_REASONS)[number];

export type StickerFilmRefusal = {
  readonly reason: StickerFilmRefusalReason;
  /** Où, dans le film : `layers[0].shapes[2].it[1].r`. Vide pour le film entier. */
  readonly path: string;
  readonly found?: number | string;
  readonly limit?: number;
};

export type StickerFilmWeight = { readonly packedBytes: number; readonly jsonBytes: number };

const MAX_REFUSALS = 24;
const MAX_NAME = 80;
const MAX_VECTOR = 256;
const MAX_DASHES = 16;
const MAX_COLOUR_STOPS = 32;
/** La version d'un Lottie : des chiffres séparés par des points, ce que tout lecteur exige avant de lire le reste. */
const LOTTIE_VERSION = /^\d+\.\d+(?:\.\d+)?$/;
const SHADOW_EFFECT = 25;
/**
 * Les six réglages de l'ombre de la découpe, à leur rang : leur type, et leur
 * nom d'After Effects. lottie-ios et lottie-android cherchent chaque réglage
 * par ce NOM, et sans lui ne dessinent pas l'ombre ; lottie-web le lit par son
 * RANG (#23238).
 */
const SHADOW_CONTROLS: readonly { readonly ty: number; readonly nm: string }[] = [
  { ty: 2, nm: 'Shadow Color' },
  { ty: 0, nm: 'Opacity' },
  { ty: 0, nm: 'Direction' },
  { ty: 0, nm: 'Distance' },
  { ty: 0, nm: 'Softness' },
  { ty: 7, nm: 'Shadow Only' },
];
const TOP_KEYS: readonly string[] = ['v', 'fr', 'ip', 'op', 'w', 'h', 'nm', 'ddd', 'assets', 'layers', 'markers'];

type Rec = Readonly<Record<string, unknown>>;

type Tally = {
  readonly refusals: readonly StickerFilmRefusal[];
  readonly items: number;
  readonly keyframes: number;
  readonly vertices: number;
};

const NOTHING: Tally = { refusals: [], items: 0, keyframes: 0, vertices: 0 };
const ONE_ITEM: Tally = { ...NOTHING, items: 1 };

/** Ajouter « rien » ne change rien : un film sain n'est presque fait que de cela, et ne paie aucune copie. */
const both = (a: Tally, b: Tally): Tally => {
  if (b === NOTHING) return a;
  if (a === NOTHING) return b;
  return {
    refusals:
      b.refusals.length === 0 || a.refusals.length >= MAX_REFUSALS ? a.refusals : [...a.refusals, ...b.refusals].slice(0, MAX_REFUSALS),
    items: a.items + b.items,
    keyframes: a.keyframes + b.keyframes,
    vertices: a.vertices + b.vertices,
  };
};

const all = (tallies: readonly Tally[]): Tally => tallies.reduce(both, NOTHING);

const refused = (reason: StickerFilmRefusalReason, path: string, more: { readonly found?: number | string; readonly limit?: number } = {}): Tally => ({
  ...NOTHING,
  refusals: [{ reason, path, ...more }],
});

const isRecord = (value: unknown): value is Rec => typeof value === 'object' && value !== null && !Array.isArray(value);

const own = (record: Rec, key: string): unknown => (Object.prototype.hasOwnProperty.call(record, key) ? record[key] : undefined);

const at = (path: string, key: string): string => (path === '' ? key : `${path}.${key}`);

const seen = (value: unknown): { readonly found?: number | string } => {
  if (typeof value === 'number') return { found: value };
  if (typeof value === 'string') return { found: value.slice(0, MAX_NAME) };
  return {};
};

const strangers = (record: Rec, known: readonly string[], path: string): Tally =>
  all(
    Object.keys(record)
      .filter((key) => !known.includes(key))
      .map((key) => refused('unknown-key', at(path, key).slice(0, MAX_NAME)))
  );

const isName = (value: unknown): boolean => typeof value === 'string' && value.length <= MAX_NAME;

/** Un nombre fini dans les bornes : ce que `scalar` accepte, sans rien écrire. */
const sound = (value: unknown, bounds: StickerFilmBounds): boolean =>
  typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= bounds.maxMagnitude;

const scalar = (value: unknown, path: string, bounds: StickerFilmBounds): Tally => {
  if (typeof value !== 'number') return refused('malformed', path);
  return sound(value, bounds) ? NOTHING : refused('out-of-range', path);
};

/** Le chemin d'une coordonnée ne s'écrit que pour celle qui est refusée : un film en porte des millions. */
const vector = (value: unknown, path: string, bounds: StickerFilmBounds): Tally => {
  if (!Array.isArray(value)) return scalar(value, path, bounds);
  if (value.length === 0 || value.length > MAX_VECTOR) return refused('malformed', path);
  if (value.every((entry) => sound(entry, bounds))) return NOTHING;
  return all(value.map((entry, index) => scalar(entry, `${path}[${index}]`, bounds)));
};

const point = (value: unknown, path: string, bounds: StickerFilmBounds): Tally =>
  Array.isArray(value) && value.length === 2 ? vector(value, path, bounds) : refused('malformed', path);

const isSoundPoint = (value: unknown, bounds: StickerFilmBounds): boolean =>
  Array.isArray(value) && value.length === 2 && sound(value[0], bounds) && sound(value[1], bounds);

/** Un tracé : ses points et leurs deux poignées, en trois tableaux de même longueur. */
const outline = (value: unknown, path: string, bounds: StickerFilmBounds): Tally => {
  if (!isRecord(value)) return refused('malformed', path);
  const [v, i, o] = [own(value, 'v'), own(value, 'i'), own(value, 'o')];
  if (typeof own(value, 'c') !== 'boolean' || !Array.isArray(v) || !Array.isArray(i) || !Array.isArray(o)) return refused('malformed', path);
  if (v.length !== i.length || v.length !== o.length) return refused('malformed', path);
  const points = (name: string, list: readonly unknown[]): Tally => {
    if (list.every((entry) => isSoundPoint(entry, bounds))) return NOTHING;
    const base = at(path, name);
    return all(list.map((entry, index) => point(entry, `${base}[${index}]`, bounds)));
  };
  return all([strangers(value, ['c', 'v', 'i', 'o'], path), points('v', v), points('i', i), points('o', o), { ...NOTHING, vertices: v.length }]);
};

const handle = (value: unknown, path: string, bounds: StickerFilmBounds): Tally =>
  isRecord(value)
    ? all([strangers(value, ['x', 'y'], path), vector(own(value, 'x'), at(path, 'x'), bounds), vector(own(value, 'y'), at(path, 'y'), bounds)])
    : refused('malformed', path);

type ValueKind = 'numbers' | 'outline';

const keyframeState = (value: unknown, path: string, kind: ValueKind, bounds: StickerFilmBounds): Tally => {
  if (!Array.isArray(value)) return refused('malformed', path);
  if (kind === 'numbers') return vector(value, path, bounds);
  return value.length === 1 ? outline(value[0], `${path}[0]`, bounds) : refused('malformed', path);
};

const keyframe = (value: unknown, path: string, kind: ValueKind, bounds: StickerFilmBounds): Tally => {
  if (!isRecord(value)) return refused('malformed', path);
  const easing = ['o', 'i'].filter((key) => own(value, key) !== undefined).map((key) => handle(own(value, key), at(path, key), bounds));
  return all([
    strangers(value, ['t', 's', 'o', 'i'], path),
    scalar(own(value, 't'), at(path, 't'), bounds),
    keyframeState(own(value, 's'), at(path, 's'), kind, bounds),
    ...easing,
  ]);
};

const instantOf = (frame: unknown): number => {
  const t = isRecord(frame) ? own(frame, 't') : undefined;
  return typeof t === 'number' ? t : Number.NaN;
};

/** Les images clés se suivent : chacune arrive après la précédente. Un instant illisible est jugé par `keyframe`. */
const inOrder = (frames: readonly unknown[]): boolean =>
  frames.every((frame, index) => index === 0 || !(instantOf(frame) <= instantOf(frames[index - 1])));

/** Ce qu'une propriété de nombres porte, à chaque état : la valeur fixe, ou celle de chaque image clé. */
const statesOf = (value: unknown): readonly unknown[] => {
  if (!isRecord(value)) return [];
  const k = own(value, 'k');
  if (own(value, 'a') !== 1) return [k];
  return Array.isArray(k) ? k.map((frame) => (isRecord(frame) ? own(frame, 's') : undefined)) : [];
};

/** Chaque état d'une propriété a-t-il la forme attendue ? La propriété elle-même est jugée par `property`. */
const everyState = (value: unknown, path: string, shaped: (state: readonly unknown[]) => boolean): Tally =>
  statesOf(value).every((state) => Array.isArray(state) && shaped(state)) ? NOTHING : refused('malformed', path);

/** Une couleur : rouge, vert, bleu, et au plus la transparence. */
const isColour = (state: readonly unknown[]): boolean => state.length === 3 || state.length === 4;

/** Les nombres d'un dégradé de `stops` arrêts : quatre par arrêt, puis des arrêts de transparence, par paires. */
const carriesStops =
  (stops: number) =>
  (state: readonly unknown[]): boolean =>
    state.length >= stops * 4 && (state.length - stops * 4) % 2 === 0;

/** Une propriété : fixe (`a: 0`) ou animée par ses images clés (`a: 1`). Une expression (`x`) est un script. */
const property = (value: unknown, path: string, kind: ValueKind, bounds: StickerFilmBounds): Tally => {
  if (!isRecord(value)) return refused('malformed', path);
  if (typeof own(value, 'x') === 'string') return refused('expression', path);
  const [animated, k] = [own(value, 'a'), own(value, 'k')];
  const keys = strangers(value, ['a', 'k'], path);
  if (animated === 0) return both(keys, kind === 'numbers' ? vector(k, at(path, 'k'), bounds) : outline(k, at(path, 'k'), bounds));
  if (animated !== 1 || !Array.isArray(k) || k.length === 0) return refused('malformed', path);
  return all([
    keys,
    inOrder(k) ? NOTHING : refused('malformed', at(path, 'k')),
    ...k.map((frame, index) => keyframe(frame, `${at(path, 'k')}[${index}]`, kind, bounds)),
    { ...NOTHING, keyframes: k.length },
  ]);
};

type Field =
  | { readonly is: 'numbers' }
  | { readonly is: 'colour' }
  | { readonly is: 'outline' }
  | { readonly is: 'number' }
  | { readonly is: 'name' }
  | { readonly is: 'dashes' }
  | { readonly is: 'colours' }
  | { readonly is: 'among'; readonly values: readonly (number | string)[] };

type Rule = { readonly fields: Readonly<Record<string, Field>>; readonly optional: readonly string[] };

const NUMBERS: Field = { is: 'numbers' };
const COLOUR: Field = { is: 'colour' };
const NUMBER: Field = { is: 'number' };
const NAME: Field = { is: 'name' };
const among = (...values: readonly (number | string)[]): Field => ({ is: 'among', values });
const rule = (fields: Readonly<Record<string, Field>>, optional: readonly string[] = []): Rule => ({ fields, optional });

const LINE: Readonly<Record<string, Field>> = { w: NUMBERS, lc: among(1, 2, 3), lj: among(1, 2, 3), ml: NUMBER, d: { is: 'dashes' } };
const GRADIENT: Readonly<Record<string, Field>> = { o: NUMBERS, r: among(1, 2), t: among(1, 2), s: NUMBERS, e: NUMBERS, g: { is: 'colours' } };

const SHAPES: ReadonlyMap<string, Rule> = new Map([
  ['sh', rule({ ks: { is: 'outline' } })],
  ['el', rule({ p: NUMBERS, s: NUMBERS })],
  ['rc', rule({ p: NUMBERS, s: NUMBERS, r: NUMBERS })],
  ['fl', rule({ c: COLOUR, o: NUMBERS, r: among(1, 2) })],
  ['st', rule({ c: COLOUR, o: NUMBERS, ...LINE }, ['d'])],
  ['gf', rule(GRADIENT)],
  ['gs', rule({ ...GRADIENT, ...LINE }, ['d'])],
  ['tm', rule({ s: NUMBERS, e: NUMBERS, o: NUMBERS, m: among(1, 2) })],
  ['tr', rule({ a: NUMBERS, p: NUMBERS, s: NUMBERS, r: NUMBERS, o: NUMBERS, sk: NUMBERS, sa: NUMBERS })],
]);

const DASH: Rule = rule({ ty: among('dash'), n: among('d', 'g', 'o'), nm: NAME, v: NUMBERS });
const SHADOW_CONTROL: Rule = rule({ ty: NUMBER, nm: NAME, ix: NUMBER, v: NUMBERS });
const SHADOW: Rule = rule({ ty: among(SHADOW_EFFECT), nm: NAME, np: NUMBER, ix: NUMBER, en: among(0, 1) });
const LAYER_TRANSFORM: Rule = rule({ o: NUMBERS, r: NUMBERS, p: NUMBERS, a: NUMBERS, s: NUMBERS });
const LAYER: Rule = rule({ ddd: among(0), ind: NUMBER, ty: among(4), nm: NAME, sr: among(1), ip: NUMBER, op: NUMBER, st: NUMBER, bm: among(0) });

const dashes = (value: unknown, path: string, bounds: StickerFilmBounds): Tally => {
  if (!Array.isArray(value) || value.length === 0 || value.length > MAX_DASHES) return refused('malformed', path);
  return all(value.map((dash, index) => ruled(dash, `${path}[${index}]`, DASH, bounds)));
};

const colours = (value: unknown, path: string, bounds: StickerFilmBounds): Tally => {
  if (!isRecord(value)) return refused('malformed', path);
  const stops = own(value, 'p');
  const counted = typeof stops === 'number' && Number.isInteger(stops) && stops >= 2 && stops <= MAX_COLOUR_STOPS;
  if (!counted) return both(strangers(value, ['p', 'k'], path), refused('malformed', at(path, 'p')));
  return all([
    strangers(value, ['p', 'k'], path),
    property(own(value, 'k'), at(path, 'k'), 'numbers', bounds),
    everyState(own(value, 'k'), at(path, 'k'), carriesStops(stops)),
  ]);
};

const field = (value: unknown, path: string, expected: Field, bounds: StickerFilmBounds): Tally => {
  switch (expected.is) {
    case 'numbers':
      return property(value, path, 'numbers', bounds);
    case 'colour':
      return both(property(value, path, 'numbers', bounds), everyState(value, path, isColour));
    case 'outline':
      return property(value, path, 'outline', bounds);
    case 'number':
      return scalar(value, path, bounds);
    case 'name':
      return isName(value) ? NOTHING : refused('malformed', path);
    case 'dashes':
      return dashes(value, path, bounds);
    case 'colours':
      return colours(value, path, bounds);
    case 'among':
      return expected.values.some((allowed) => allowed === value) ? NOTHING : refused('malformed', path);
  }
};

/** Un objet jugé par sa règle : ses clés sont celles de la règle, plus `extra` que l'appelant juge lui-même. */
const ruled = (value: unknown, path: string, expected: Rule, bounds: StickerFilmBounds, extra: readonly string[] = []): Tally => {
  if (!isRecord(value)) return refused('malformed', path);
  const required = Object.entries(expected.fields).filter(([key]) => !expected.optional.includes(key) || own(value, key) !== undefined);
  return all([
    strangers(value, [...Object.keys(expected.fields), ...extra], path),
    ...required.map(([key, wanted]) => field(own(value, key), at(path, key), wanted, bounds)),
  ]);
};

const piece = (value: unknown, path: string, depth: number, bounds: StickerFilmBounds): Tally => {
  if (!isRecord(value)) return refused('malformed', path);
  const ty = own(value, 'ty');
  if (ty === 'gr') return group(value, path, depth, bounds);
  const expected = typeof ty === 'string' ? SHAPES.get(ty) : undefined;
  if (expected === undefined) return refused('unknown-shape', at(path, 'ty'), seen(ty));
  return both(ONE_ITEM, ruled(value, path, expected, bounds, ['ty']));
};

const group = (value: Rec, path: string, depth: number, bounds: StickerFilmBounds): Tally => {
  if (depth > bounds.maxDepth) return refused('too-complex', path, { found: depth, limit: bounds.maxDepth });
  const children = own(value, 'it');
  if (!Array.isArray(children)) return refused('malformed', at(path, 'it'));
  const name = own(value, 'nm');
  return all([
    ONE_ITEM,
    strangers(value, bounds.groupNames === true ? ['ty', 'it', 'nm'] : ['ty', 'it'], path),
    bounds.groupNames === true && name !== undefined && !isName(name) ? refused('malformed', at(path, 'nm')) : NOTHING,
    ...children.map((child, index) => piece(child, `${at(path, 'it')}[${index}]`, depth + 1, bounds)),
  ]);
};

/** L'ombre de la découpe : la seule ombre que l'exporteur écrit, à ses six réglages près. */
const shadow = (value: unknown, path: string, bounds: StickerFilmBounds): Tally => {
  if (!isRecord(value) || own(value, 'ty') !== SHADOW_EFFECT) return refused('unknown-effect', path);
  const controls = own(value, 'ef');
  if (!Array.isArray(controls) || controls.length !== SHADOW_CONTROLS.length) return refused('unknown-effect', path);
  if (!controls.every((control, index) => isRecord(control) && own(control, 'ty') === SHADOW_CONTROLS[index]?.ty)) return refused('unknown-effect', path);
  return all([
    ruled(value, path, SHADOW, bounds, ['ef']),
    ...controls.map((control, index) => ruled(control, `${at(path, 'ef')}[${index}]`, SHADOW_CONTROL, bounds)),
  ]);
};

const effects = (value: unknown, path: string, bounds: StickerFilmBounds): Tally => {
  if (!Array.isArray(value)) return refused('unknown-effect', path);
  return value.length === 1 ? shadow(value[0], `${path}[0]`, bounds) : refused('unknown-effect', path, { found: value.length });
};

const layer = (value: unknown, path: string, bounds: StickerFilmBounds): Tally => {
  if (!isRecord(value)) return refused('malformed', path);
  const ty = own(value, 'ty');
  if (ty !== 4) return refused('unknown-layer', at(path, 'ty'), seen(ty));
  const shapes = own(value, 'shapes');
  const ef = own(value, 'ef');
  return all([
    ruled(value, path, LAYER, bounds, ['ks', 'shapes', 'ef']),
    ruled(own(value, 'ks'), at(path, 'ks'), LAYER_TRANSFORM, bounds),
    Array.isArray(shapes)
      ? all(shapes.map((shape, index) => piece(shape, `${at(path, 'shapes')}[${index}]`, 1, bounds)))
      : refused('malformed', at(path, 'shapes')),
    ef === undefined ? NOTHING : effects(ef, at(path, 'ef'), bounds),
  ]);
};

const layers = (value: unknown, bounds: StickerFilmBounds): Tally => {
  if (!Array.isArray(value) || value.length === 0) return refused('malformed', 'layers');
  if (value.length > bounds.maxLayers) return refused('too-complex', 'layers', { found: value.length, limit: bounds.maxLayers });
  return all(value.map((entry, index) => layer(entry, `layers[${index}]`, bounds)));
};

const frame = (film: Rec, bounds: StickerFilmBounds): Tally => {
  const [w, h] = [own(film, 'w'), own(film, 'h')];
  if (typeof w !== 'number' || typeof h !== 'number') return refused('malformed', typeof w !== 'number' ? 'w' : 'h');
  if (w > bounds.maxSide || !(w >= bounds.minSide)) return refused('frame', 'w', { found: w, limit: w > bounds.maxSide ? bounds.maxSide : bounds.minSide });
  return w === h ? NOTHING : refused('frame', 'h', { found: h, limit: w });
};

const assets = (value: unknown): Tally => {
  if (value === undefined) return NOTHING;
  if (!Array.isArray(value)) return refused('malformed', 'assets');
  return value.length === 0 ? NOTHING : refused('external-asset', 'assets', { found: value.length });
};

const header = (film: Rec, bounds: StickerFilmBounds): Tally => {
  const v = own(film, 'v');
  const fr = own(film, 'fr');
  return all([
    typeof v === 'string' && v.length <= 16 && LOTTIE_VERSION.test(v) ? NOTHING : refused('malformed', 'v'),
    isName(own(film, 'nm')) ? NOTHING : refused('malformed', 'nm'),
    own(film, 'ddd') === 0 ? NOTHING : refused('malformed', 'ddd'),
    own(film, 'ip') === 0 ? NOTHING : refused('malformed', 'ip'),
    fr === bounds.rate ? NOTHING : refused('rate', 'fr', { ...seen(fr), limit: bounds.rate }),
    frame(film, bounds),
    assets(own(film, 'assets')),
  ]);
};

type LoopStart = { readonly from: number; readonly refusals: Tally };

/** Où commence la boucle : à zéro, ou à l'instant du seul repère admis, celui du profil. */
const loopStart = (value: unknown, frames: number, name: string): LoopStart => {
  const none = (refusals: Tally): LoopStart => ({ from: 0, refusals });
  if (value === undefined) return none(NOTHING);
  if (!Array.isArray(value)) return none(refused('marker', 'markers'));
  if (value.length === 0) return none(NOTHING);
  const marker: unknown = value[0];
  if (value.length > 1 || !isRecord(marker)) return none(refused('marker', 'markers', { found: value.length }));
  const [cm, tm, dr] = [own(marker, 'cm'), own(marker, 'tm'), own(marker, 'dr')];
  if (cm !== name) return none(refused('marker', 'markers[0].cm', seen(cm)));
  if (typeof tm !== 'number' || !Number.isInteger(tm) || !(tm > 0 && tm < frames)) return none(refused('marker', 'markers[0].tm', seen(tm)));
  if (typeof dr !== 'number' || !(dr >= 0 && dr <= frames)) return none(refused('marker', 'markers[0].dr', seen(dr)));
  return { from: tm, refusals: strangers(marker, ['cm', 'tm', 'dr'], 'markers[0]') };
};

const framesOf = (film: Rec): number | null => {
  const frames = own(film, 'op');
  return typeof frames === 'number' && Number.isInteger(frames) && frames > 0 ? frames : null;
};

const timing = (film: Rec, bounds: StickerFilmBounds): Tally => {
  const frames = framesOf(film);
  if (frames === null) return refused('malformed', 'op');
  const start = loopStart(own(film, 'markers'), frames, bounds.loopMarker);
  const loop = frames - start.from;
  return all([
    start.refusals,
    start.from > bounds.maxEntranceFrames ? refused('too-long', 'markers[0].tm', { found: start.from, limit: bounds.maxEntranceFrames }) : NOTHING,
    loop > bounds.maxLoopFrames ? refused('too-long', 'op', { found: loop, limit: bounds.maxLoopFrames }) : NOTHING,
  ]);
};

const complexity = (walked: Tally, bounds: StickerFilmBounds): readonly StickerFilmRefusal[] =>
  (
    [
      [walked.items, bounds.maxItems],
      [walked.keyframes, bounds.maxKeyframes],
      [walked.vertices, bounds.maxVertices],
    ] as const
  )
    .filter(([found, limit]) => found > limit)
    .map(([found, limit]) => ({ reason: 'too-complex' as const, path: 'layers', found, limit }));

/**
 * Le poids d'un film, jugé seul : la passerelle pèse la source avant de la
 * lire, puis le paquet qu'elle vient d'écrire, sans reparcourir le film.
 */
export const weighStickerFilm = (weight: StickerFilmWeight, bounds: StickerFilmBounds = CREATOR_STICKER_FILM_BOUNDS): readonly StickerFilmRefusal[] =>
  weighed(weight, bounds);

const weighed = (weight: StickerFilmWeight, bounds: StickerFilmBounds): readonly StickerFilmRefusal[] =>
  (
    [
      [weight.packedBytes, bounds.maxPackedBytes],
      [weight.jsonBytes, bounds.maxJsonBytes],
    ] as const
  )
    .filter(([found, limit]) => !(found <= limit))
    .map(([found, limit]) => ({ reason: 'too-heavy' as const, path: '', found, limit }));

/**
 * Ce film a-t-il le droit d'être déposé ? Rend ses refus, chacun avec sa raison
 * et son chemin ; une liste vide l'admet. `film` est le JSON de l'animation,
 * déjà lu ; `weight` son poids, empaqueté et déplié.
 */
export function judgeStickerFilm(
  film: unknown,
  weight: StickerFilmWeight,
  bounds: StickerFilmBounds = CREATOR_STICKER_FILM_BOUNDS
): readonly StickerFilmRefusal[] {
  const heavy = weighed(weight, bounds);
  if (heavy.length > 0) return heavy;
  if (!isRecord(film)) return [{ reason: 'malformed', path: '' }];
  const walked = all([strangers(film, TOP_KEYS, ''), header(film, bounds), timing(film, bounds), layers(own(film, 'layers'), bounds)]);
  return [...walked.refusals, ...complexity(walked, bounds)].slice(0, MAX_REFUSALS);
}

export type StickerFilmTiming = { readonly frames: number; readonly loopFrom: number };

/**
 * La durée d'un film et l'image où sa boucle commence, lues comme la loi les
 * lit au profil donné : `null` quand la durée ou le repère ne se lisent pas. Ne
 * dit rien du droit du film à être déposé, qui reste l'affaire de `judgeStickerFilm`.
 */
export function stickerFilmTiming(film: unknown, bounds: StickerFilmBounds = CREATOR_STICKER_FILM_BOUNDS): StickerFilmTiming | null {
  if (!isRecord(film)) return null;
  const frames = framesOf(film);
  if (frames === null) return null;
  const start = loopStart(own(film, 'markers'), frames, bounds.loopMarker);
  return start.refusals.refusals.length > 0 ? null : { frames, loopFrom: start.from };
}

const isNumberList = (list: readonly unknown[]): boolean => list.length === 0 || typeof list[0] === 'number';

/** Chaque réglage de l'ombre prend le nom de son rang, à la place qu'avait le sien : lottie-android lit le nom avant la valeur. */
const canonicalShadow = (effect: Rec): Rec => {
  const controls = own(effect, 'ef');
  if (!Array.isArray(controls)) return effect;
  return { ...effect, ef: controls.map((control, index) => (isRecord(control) ? { ...control, nm: SHADOW_CONTROLS[index]?.nm ?? '' } : control)) };
};

const unnamed = (value: unknown): unknown => {
  if (Array.isArray(value)) return isNumberList(value) ? value : value.map(unnamed);
  if (!isRecord(value)) return value;
  const kept = Object.fromEntries(Object.keys(value).map((key) => [key, key === 'nm' ? '' : unnamed(own(value, key))]));
  return own(value, 'ty') === SHADOW_EFFECT ? canonicalShadow(kept) : kept;
};

/**
 * La forme GARDÉE d'un film admis : le film prend le nom de son sticker,
 * chaque réglage de l'ombre de la découpe le nom canonique de son rang, et
 * tout autre nom (`nm`) est vidé. Un nom de calque, de forme ou d'effet ne sert
 * à aucun lecteur ; celui d'un réglage de l'ombre, si : lottie-ios et
 * lottie-android le cherchent, et sans lui perdent l'ombre que lottie-web
 * dessine par le rang (#23238). Les noms sont le seul texte libre que le
 * vocabulaire admette : un film gardé ne porte donc que ceux que l'appelant
 * et la loi écrivent, aucun que personne n'a relu. Ne s'applique qu'à un film
 * que `judgeStickerFilm` admet ; les nombres et les tracés ne sont pas recopiés.
 */
export function unnamedStickerFilm(film: unknown, name: string): unknown {
  const kept = unnamed(film);
  return isRecord(kept) ? { ...kept, nm: name } : kept;
}
