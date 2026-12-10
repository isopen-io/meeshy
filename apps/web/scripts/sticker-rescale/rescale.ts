/**
 * LA TOILE 512 D'UN FILM DE STICKER (#23144) — un sticker publié voyage dans
 * un pack, en `.lottie` sur une toile de 512 (décision #23141, § 3). Les films
 * de Meeshy ont été tournés sur des toiles de 216 (Mee) à 300 (catalogue) :
 * ils passent à 512 par une TRANSFORMATION de leur racine, jamais en les
 * retournant. Le tournage mesure un dessin image par image dans Chromium ; le
 * rejouer changerait des milliers de films pour un simple changement de toile.
 *
 * ## Le dessin s'agrandit dans un groupe, pas dans le transform du calque
 *
 * Le vocabulaire d'un film n'a ni précomposition ni calque nul : la racine
 * d'un film, c'est le dessin de chacun de ses calques. Chaque dessin est
 * enveloppé, tel quel, dans UN groupe dont le transform l'agrandit de
 * 512/côté ; la position et l'ancre du calque passent sur la nouvelle toile,
 * son échelle et sa rotation restent.
 *
 * Agrandir par l'échelle du CALQUE donnait la même image dans lottie-web,
 * mais pas dans lottie-ios : son moteur « main thread », celui qui rasterise
 * les images fixes d'un sticker (`LottieFilm.still`), pose l'ombre de la
 * découpe sur la composition et le transform sur le calque de contenu. Une
 * ombre posée hors du calque ne suit pas son échelle : elle aurait été deux
 * fois plus fine sur l'image fixe que dans l'animation. Ici, le calque n'est
 * jamais agrandi : l'espace du calque et celui de la composition ne diffèrent
 * que d'une translation, et l'ombre se lit pareil dans tous les moteurs.
 *
 * ## L'ombre de la découpe s'agrandit avec le dessin
 *
 * Ses deux longueurs, la distance et la douceur, sont portées à l'échelle ;
 * sa couleur, son opacité et sa direction restent. Les réglages sont lus à
 * leur rang, celui que le juge du format impose (`judgeStickerFilm`).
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
 * transformation agrandit tout ce que ce vocabulaire porte de longueurs à la
 * racine, et laisse passer le reste tel quel : un masque, un effet inconnu ou
 * un calque d'un autre type sont refusés par le juge, avec leur chemin.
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

/** Les deux premières composantes d'un vecteur (x, y) à l'échelle ; la profondeur reste. Un vecteur illisible passe tel quel. */
const scaledPoint = (value: unknown, scale: number): unknown =>
  Array.isArray(value) ? value.map((entry: unknown, index) => (index < 2 && typeof entry === 'number' ? entry * scale : entry)) : value;

const scaledNumber = (value: unknown, scale: number): unknown => (typeof value === 'number' ? value * scale : value);

/** Une propriété, fixe (`a: 0`) ou animée (`a: 1`) : chaque état passe par `scaled`, les courbes restent. */
const scaledProperty = (property: unknown, scaled: (state: unknown) => unknown): unknown => {
  if (!isRecord(property)) return property;
  const states = own(property, 'k');
  if (own(property, 'a') === 0) return { ...property, k: scaled(states) };
  if (own(property, 'a') !== 1 || !Array.isArray(states)) return property;
  return { ...property, k: states.map((frame: unknown) => (isRecord(frame) ? { ...frame, s: scaled(own(frame, 's')) } : frame)) };
};

const pointProperty = (property: unknown, scale: number): unknown => scaledProperty(property, (state) => scaledPoint(state, scale));

/** Un nombre seul, ou le premier d'un état animé (`s: [v]`) : la distance et la douceur d'une ombre. */
const lengthProperty = (property: unknown, scale: number): unknown =>
  scaledProperty(property, (state) => (Array.isArray(state) ? scaledPoint(state, scale) : scaledNumber(state, scale)));

const fixed = (k: number | readonly number[]): Rec => ({ a: 0, k });

/** Le transform du groupe qui enveloppe le dessin d'un calque : l'agrandissement, et rien d'autre. */
const rootTransform = (scale: number): Rec => ({
  ty: 'tr',
  a: fixed([0, 0]),
  p: fixed([0, 0]),
  s: fixed([scale * 100, scale * 100]),
  r: fixed(0),
  o: fixed(100),
  sk: fixed(0),
  sa: fixed(0),
});

const wrappedShapes = (shapes: unknown, scale: number): unknown => (Array.isArray(shapes) ? [{ ty: 'gr', it: [...shapes, rootTransform(scale)] }] : shapes);

/** La position et l'ancre du calque passent sur la nouvelle toile ; son échelle, sa rotation et son opacité restent. */
const layerTransform = (ks: unknown, scale: number): unknown =>
  isRecord(ks) ? { ...ks, p: pointProperty(own(ks, 'p'), scale), a: pointProperty(own(ks, 'a'), scale) } : ks;

const shadowControl = (control: unknown, index: number, scale: number): unknown => {
  if (!isRecord(control) || (index !== SHADOW_DISTANCE && index !== SHADOW_SOFTNESS)) return control;
  return { ...control, v: lengthProperty(own(control, 'v'), scale) };
};

const scaledEffect = (effect: unknown, scale: number): unknown => {
  if (!isRecord(effect) || own(effect, 'ty') !== SHADOW_EFFECT) return effect;
  const controls = own(effect, 'ef');
  return Array.isArray(controls) ? { ...effect, ef: controls.map((control: unknown, index) => shadowControl(control, index, scale)) } : effect;
};

const scaledLayer = (layer: unknown, scale: number): unknown => {
  if (!isRecord(layer)) return layer;
  const effects = own(layer, 'ef');
  return {
    ...layer,
    ks: layerTransform(own(layer, 'ks'), scale),
    shapes: wrappedShapes(own(layer, 'shapes'), scale),
    ...(Array.isArray(effects) ? { ef: effects.map((effect: unknown) => scaledEffect(effect, scale)) } : {}),
  };
};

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
