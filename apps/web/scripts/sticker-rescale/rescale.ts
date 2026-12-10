/**
 * LA TOILE 512 D'UN FILM DE STICKER (#23144) — un sticker publié voyage dans
 * un pack, en `.lottie` sur une toile de 512 (décision #23141, § 3). Les films
 * de Meeshy ont été tournés sur des toiles de 216 (Mee) à 300 (catalogue) :
 * ils passent à 512 par une TRANSFORMATION de leurs données, jamais en les
 * retournant. Le tournage mesure un dessin image par image dans Chromium ; le
 * rejouer changerait des milliers de films pour un simple changement de toile.
 *
 * ## Le dessin s'agrandit dans ses LONGUEURS : aucune échelle ne change
 *
 * Chaque longueur que le vocabulaire d'un film porte est multipliée par
 * 512/côté : les sommets d'un tracé et leurs tangentes, la position et la
 * taille d'une ellipse ou d'un rectangle et l'arrondi de ses coins,
 * l'épaisseur d'un trait et ses tirets, les extrémités d'un dégradé, la
 * position et l'ancre de chaque transform, de calque comme de groupe, et la
 * distance et la douceur de l'ombre de la découpe. Les échelles, les
 * rotations, les biais, les opacités, les couleurs, les coupes et les courbes
 * des images clés restent.
 *
 * Aucune échelle ne change parce que les lecteurs ne lisent pas l'ombre de la
 * découpe dans le même espace :
 *
 * - lottie-web la pose sur le calque : une échelle de groupe ne la touche pas ;
 * - lottie-ios la pose sur la composition dans son moteur « main thread »
 *   (celui des images fixes, `LottieFilm.still`) et sur le calque dans son
 *   moteur Core Animation : une échelle de CALQUE les sépare ;
 * - lottie-android (6.5.2, `DropShadowKeyframeAnimation.applyTo`) la pose sur
 *   chaque forme, à l'échelle de la matrice qui la dessine, celle du calque
 *   retirée : une échelle de GROUPE l'agrandit une seconde fois.
 *
 * Un film dont seules les longueurs changent se lit, dans chaque lecteur,
 * comme ce lecteur lisait l'original, agrandi. Un transform existant n'en
 * reçoit pas de second à côté de lui (lottie-ios garde le dernier d'un
 * groupe, lottie-android le premier).
 *
 * ## Au centième de pixel
 *
 * Une longueur agrandie est arrondie au centième de pixel de la toile 512.
 * Les films d'origine sont écrits au centième de LEUR toile, une grille plus
 * grossière ; le film agrandi garde ainsi un poids voisin du sien (90,6 Ko au
 * plus, pour une borne de 96).
 *
 * ## La boucle devient le repère `loop`
 *
 * L'image où la boucle d'une fusion commence (`loopFrom`, lue dans l'index du
 * catalogue) devient le repère `loop` que lisent les lecteurs Lottie et le
 * profil de publication. Un repère « boucle » est renommé ; une entrée sans
 * repère reçoit le sien ; un repère qui contredit l'index est un problème,
 * jamais une boucle inventée ni perdue.
 *
 * ## Ce que la transformation ne connaît pas, elle le laisse au juge
 *
 * Seul `judgeStickerFilm` dit ce qu'un film a le droit de contenir. La
 * transformation agrandit toutes les longueurs de ce vocabulaire, et laisse
 * passer le reste tel quel : un masque, une forme, un effet inconnu ou un
 * calque d'un autre type sont refusés par le juge, avec leur chemin.
 */
import { STICKER_FILM_LOOP_MARKER, STICKER_FILM_PUBLICATION_LOOP_MARKER } from '@meeshy/shared/utils/sticker-film-format';

/** Le côté de la toile d'un film publié dans un pack (décision #23141, § 3). */
export const PUBLICATION_CANVAS = 512;

type Rec = Readonly<Record<string, unknown>>;

export type RescaleProblem = { readonly path: string; readonly reason: string };

export type RescaledFilm = {
  /** Le film sur la toile de 512, prêt à empaqueter. */
  readonly animation: Rec;
  /** Le facteur appliqué au dessin : 512 / côté d'origine. */
  readonly scale: number;
};

export type RescaleOutcome = { readonly ok: true; readonly film: RescaledFilm } | { readonly ok: false; readonly problem: RescaleProblem };

/** Le rang de la distance et de la douceur parmi les six réglages de l'ombre de la découpe. */
const SHADOW_DISTANCE = 3;
const SHADOW_SOFTNESS = 4;
const SHADOW_EFFECT = 25;
const LOOP_MARKERS: readonly string[] = [STICKER_FILM_LOOP_MARKER, STICKER_FILM_PUBLICATION_LOOP_MARKER];

const isRecord = (value: unknown): value is Rec => typeof value === 'object' && value !== null && !Array.isArray(value);

const own = (record: Rec, key: string): unknown => (Object.prototype.hasOwnProperty.call(record, key) ? record[key] : undefined);

const problem = (path: string, reason: string): RescaleOutcome => ({ ok: false, problem: { path, reason } });

/** Le centième de pixel de la toile 512. */
const HUNDREDTHS = 100;

type Reshape = (value: unknown) => unknown;

/** Une longueur agrandie, au centième ; ce qui n'est pas un nombre passe tel quel. */
const length = (value: unknown, scale: number): unknown => (typeof value === 'number' ? Math.round(value * scale * HUNDREDTHS) / HUNDREDTHS : value);

/** Un point ou une taille : ses deux premières composantes (x, y) ; la profondeur reste. */
const point = (value: unknown, scale: number): unknown => (Array.isArray(value) ? value.map((entry: unknown, index) => (index < 2 ? length(entry, scale) : entry)) : value);

/** Une longueur seule, ou chacune d'un état animé (`s: [v]`) : une épaisseur, un arrondi, un tiret, une distance. */
const lengths = (value: unknown, scale: number): unknown => (Array.isArray(value) ? value.map((entry: unknown) => length(entry, scale)) : length(value, scale));

/** Le même objet, chaque clé de `reshapes` qu'il porte passée par sa fonction, à sa place. */
const reshaped = (record: Rec, reshapes: Readonly<Record<string, Reshape>>): Rec =>
  Object.fromEntries(
    Object.entries(record).map(([key, value]) => {
      const reshape = Object.prototype.hasOwnProperty.call(reshapes, key) ? reshapes[key] : undefined;
      return [key, reshape === undefined ? value : reshape(value)];
    })
  );

const each = (value: unknown, reshape: Reshape): unknown => (Array.isArray(value) ? value.map((entry: unknown) => reshape(entry)) : value);

/** Une propriété, fixe (`a: 0`) ou animée (`a: 1`) : chaque état passe par `state` ; les courbes des images clés restent. */
const property =
  (state: Reshape): Reshape =>
  (value) => {
    if (!isRecord(value)) return value;
    const states = own(value, 'k');
    if (own(value, 'a') === 0) return { ...value, k: state(states) };
    if (own(value, 'a') !== 1) return value;
    return { ...value, k: each(states, (frame) => (isRecord(frame) ? reshaped(frame, { s: state }) : frame)) };
  };

const pointProperty = (scale: number): Reshape => property((state) => point(state, scale));
const lengthProperty = (scale: number): Reshape => property((state) => lengths(state, scale));

/** Un tracé : ses sommets et leurs tangentes, relatives au sommet, donc des longueurs aussi. */
const trace = (value: unknown, scale: number): unknown => {
  if (!isRecord(value)) return value;
  const points: Reshape = (list) => each(list, (entry) => point(entry, scale));
  return reshaped(value, { v: points, i: points, o: points });
};

/** L'état d'un tracé : le tracé lui-même (fixe), ou la liste d'un tracé (image clé). */
const outlineProperty = (scale: number): Reshape => property((state) => (Array.isArray(state) ? each(state, (entry) => trace(entry, scale)) : trace(state, scale)));

/** Les tirets d'un trait : tiret, espace et décalage sont trois longueurs. */
const dashes =
  (scale: number): Reshape =>
  (value) =>
    each(value, (entry) => (isRecord(entry) ? reshaped(entry, { v: lengthProperty(scale) }) : entry));

/** Les longueurs de chaque forme du vocabulaire ; un remplissage et une coupe n'en ont pas. */
type ShapeLengths = (scale: number) => Readonly<Record<string, Reshape>>;

const SHAPE_LENGTHS: ReadonlyMap<string, ShapeLengths> = new Map<string, ShapeLengths>([
  ['sh', (scale: number) => ({ ks: outlineProperty(scale) })],
  ['el', (scale: number) => ({ p: pointProperty(scale), s: pointProperty(scale) })],
  ['rc', (scale: number) => ({ p: pointProperty(scale), s: pointProperty(scale), r: lengthProperty(scale) })],
  ['st', (scale: number) => ({ w: lengthProperty(scale), d: dashes(scale) })],
  ['gf', (scale: number) => ({ s: pointProperty(scale), e: pointProperty(scale) })],
  ['gs', (scale: number) => ({ s: pointProperty(scale), e: pointProperty(scale), w: lengthProperty(scale), d: dashes(scale) })],
  ['tr', (scale: number) => ({ a: pointProperty(scale), p: pointProperty(scale) })],
]);

const scaledShape = (shape: unknown, scale: number): unknown => {
  if (!isRecord(shape)) return shape;
  const ty = own(shape, 'ty');
  if (ty === 'gr') return reshaped(shape, { it: (items) => each(items, (item) => scaledShape(item, scale)) });
  const lengthsOf = typeof ty === 'string' ? SHAPE_LENGTHS.get(ty) : undefined;
  return lengthsOf === undefined ? shape : reshaped(shape, lengthsOf(scale));
};

/** La distance et la douceur de l'ombre de la découpe ; sa couleur, son opacité et sa direction restent. */
const shadowControl = (control: unknown, index: number, scale: number): unknown => {
  if (!isRecord(control) || (index !== SHADOW_DISTANCE && index !== SHADOW_SOFTNESS)) return control;
  return reshaped(control, { v: lengthProperty(scale) });
};

const scaledEffect = (effect: unknown, scale: number): unknown => {
  if (!isRecord(effect) || own(effect, 'ty') !== SHADOW_EFFECT) return effect;
  const controls = own(effect, 'ef');
  return Array.isArray(controls) ? { ...effect, ef: controls.map((control: unknown, index) => shadowControl(control, index, scale)) } : effect;
};

/** La position et l'ancre du calque passent sur la nouvelle toile ; son échelle, sa rotation et son opacité restent. */
const scaledLayer = (layer: unknown, scale: number): unknown =>
  isRecord(layer)
    ? reshaped(layer, {
        ks: (ks) => (isRecord(ks) ? reshaped(ks, { p: pointProperty(scale), a: pointProperty(scale) }) : ks),
        shapes: (shapes) => each(shapes, (shape) => scaledShape(shape, scale)),
        ef: (effects) => each(effects, (effect) => scaledEffect(effect, scale)),
      })
    : layer;

type Loop = { readonly markers: readonly Rec[] | null } | { readonly problem: string };

const isInteger = (value: unknown): value is number => typeof value === 'number' && Number.isInteger(value);

/** Le repère `loop` du film agrandi, ou `null` quand il boucle en entier. */
const loopOf = (film: Rec, loopFrom: number): Loop => {
  const markers = own(film, 'markers');
  const frames = own(film, 'op');
  const listed = Array.isArray(markers) ? markers : markers === undefined ? [] : null;
  if (listed === null) return { problem: 'repères illisibles' };
  if (loopFrom === 0) return listed.length === 0 ? { markers: null } : { problem: 'un repère que l’index ne connaît pas' };
  if (!isInteger(frames) || !isInteger(loopFrom) || !(loopFrom > 0 && loopFrom < frames)) return { problem: `la boucle commence hors du film (${loopFrom})` };
  if (listed.length === 0) return { markers: [{ cm: STICKER_FILM_PUBLICATION_LOOP_MARKER, tm: loopFrom, dr: frames - loopFrom }] };
  const [marker] = listed;
  const named = isRecord(marker) && LOOP_MARKERS.includes(String(own(marker, 'cm')));
  if (listed.length > 1 || !isRecord(marker) || !named || own(marker, 'tm') !== loopFrom) return { problem: 'le repère de la boucle contredit l’index' };
  return { markers: [{ ...marker, cm: STICKER_FILM_PUBLICATION_LOOP_MARKER }] };
};

const isSide = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value > 0;

/**
 * Porte un film sur la toile de 512. `loopFrom` est l'image où sa boucle
 * commence, telle que l'index du catalogue la donne (0 : le film boucle en
 * entier). Rend une COPIE ; le film d'origine n'est jamais modifié.
 */
export function rescaleStickerFilm(film: unknown, o: { readonly loopFrom: number }): RescaleOutcome {
  if (!isRecord(film)) return problem('', 'film illisible');
  const [w, h] = [own(film, 'w'), own(film, 'h')];
  if (!isSide(w)) return problem('w', 'toile illisible');
  if (h !== w) return problem('h', 'toile non carrée');
  const loop = loopOf(film, o.loopFrom);
  if ('problem' in loop) return problem('markers', loop.problem);
  const scale = PUBLICATION_CANVAS / w;
  const layers = own(film, 'layers');
  const kept = Object.entries(film).filter(([key]) => key !== 'markers');
  const animation = Object.fromEntries([
    ...kept.map(([key, value]): [string, unknown] => {
      if (key === 'w' || key === 'h') return [key, PUBLICATION_CANVAS];
      if (key === 'layers') return [key, Array.isArray(layers) ? layers.map((layer: unknown) => scaledLayer(layer, scale)) : layers];
      return [key, value];
    }),
    ...(loop.markers === null ? [] : [['markers', loop.markers] as const]),
  ]);
  return { ok: true, film: { animation, scale } };
}
