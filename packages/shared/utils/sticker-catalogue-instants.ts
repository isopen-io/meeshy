/**
 * Les zones de texte des Instants du CATALOGUE (#23796), tirées du RELEVÉ des lignes de donnée de chaque
 * dessin (`apps/web/public/stickers/catalogue/instants-lignes.json`, `apps/web/scripts/catalogue-instants.ts`,
 * #23589) : la description que l'iOS réécrit déjà dans le style du dessin (#23591). Une seule description
 * des lignes sert donc les deux lecteurs : le client qui connaît le catalogue, et toute lecture par
 * référence de pack (web, Android, l'étagère installée d'iOS).
 *
 *   - un emplacement du relevé (`ligne.1`) devient une zone sous la même clé, sans son point (`ligne1`) :
 *     le message d'un Instant du catalogue et la référence de son pack nomment la même valeur ;
 *   - sa boîte reprend la ligne dessinée : son centre, sa ligne de base, la place qu'elle occupait, sa taille,
 *     et son inclinaison (`rotation`, autour du centre de la boîte), sur la toile de 512 ;
 *   - sa couleur est l'encre de la ligne (la dernière couche peinte, le halo venant avant) ;
 *   - un emplacement écrit en plusieurs lignes devient UNE zone à morceaux (#23531, `sticker-zone-split.ts`) :
 *     un texte réparti (« Touche pas à / mon frère »), les parts d'une valeur (« 12 » et « 00 » d'une
 *     horloge), une heure dans la forme du dessin (« Déjà 02 / h 13 ?! ») ; la boîte de la zone contient ses
 *     morceaux, chacun à la place, à la taille et dans l'inclinaison de sa ligne ;
 *   - deux lignes voisines qui se recouvrent se partagent la place, chacune gardant au moins le côté minimal ;
 *   - ce qu'une zone ne sait pas écrire laisse le dessin ENTIER, sans aucune zone : un cadran, un afficheur à
 *     segments, une heure en toutes lettres, un emplacement dessiné deux fois sans répartition.
 *
 * Le film PUBLIÉ d'un Instant à zones est son film SANS donnée (`films-instants/`, #23590), celui que l'iOS
 * joue déjà : la conversion vers la toile de 512 le prend à la place du film du catalogue
 * (`zonedCatalogueInstants`, lue par `generate:sticker-packs` et par `apps/web/scripts/sticker-rescale`). Le
 * film du catalogue, que lisent les anciens clients, garde son exemple.
 */
import * as z from 'zod/mini';
import {
  STICKER_LINE_HEIGHT,
  STICKER_PACK_LIMITS,
  STICKER_SLOT_PATTERN,
  STICKER_TEXT_BASELINE,
  fitStickerText,
  isStickerZoneFont,
  longestStickerText,
  stickerTextWidth,
  type StickerTextWeight,
  type StickerTextZone,
} from '../types/sticker-pack.js';
import { STICKER_CATALOGUE_PACKS } from '../types/sticker-catalogue.js';
import { stickerGaugeSchema, type StickerGauge, type StickerGaugeMatrix } from '../types/sticker-gauge.js';
import { isStickerZoneTemplate, stickerZoneWritten } from '../types/sticker-zone-pieces.js';
import { STICKER_ZONE_SPLIT_LIMITS, type StickerZonePiece, type StickerZoneSplit } from '../types/sticker-zone-split.js';
import { STICKER_CATALOGUE_INSTANTS_VERSION, type CatalogueInstantIndex, type CatalogueInstantLine } from '../types/sticker-catalogue-instants.js';

const num = z.number();
const layerSchema = z.object({ fill: z.nullable(z.string()), stroke: z.nullable(z.string()), sw: num, opacity: num });
const lineSchema = z.object({
  slot: z.nullable(z.string()),
  datum: z.string(),
  text: z.string(),
  part: z.nullable(z.object({ separator: z.string(), index: num })),
  up: z.boolean(),
  font: z.string(),
  size: z.number().check(z.positive()),
  x: num,
  y: num,
  w: z.number().check(z.gte(0)),
  ls: num,
  m: z.tuple([num, num, num, num, num, num]),
  layers: z.array(layerSchema),
  pd: z.string(),
  form: z.optional(z.object({ template: z.string(), value: z.string() })),
  flow: z.optional(z.object({ index: num, widths: z.array(num) })),
});
const itemSchema = z.object({ src: z.string(), freeze: z.array(z.string()), lines: z.array(lineSchema), clock: z.optional(z.unknown()), display: z.optional(z.unknown()), gauge: z.optional(z.unknown()) });
const indexSchema = z.object({
  v: z.literal(STICKER_CATALOGUE_INSTANTS_VERSION),
  box: z.number().check(z.positive()),
  fonts: z.record(z.string(), z.object({ file: z.string(), weight: z.nullable(num) })),
  items: z.record(z.string(), itemSchema),
});

/** Ce que les zones lisent d'un dessin du relevé : ses lignes, s'il montre l'heure autrement qu'en texte, et sa jauge. */
export type CatalogueInstantReading = {
  readonly lines: readonly CatalogueInstantLine[];
  readonly clock?: unknown;
  readonly display?: unknown;
  readonly gauge?: unknown;
};

export type CatalogueInstantIndexReading = Pick<CatalogueInstantIndex, 'v' | 'box' | 'fonts'> & {
  readonly items: Readonly<Record<string, CatalogueInstantReading>>;
};

/** Le relevé, lu au seuil : un fichier d'une autre forme arrête tout. */
export function parseCatalogueInstantIndex(value: unknown): CatalogueInstantIndexReading {
  const parsed = indexSchema.safeParse(value);
  if (!parsed.success) throw new Error(`instants-lignes.json illisible : ${parsed.error.issues.slice(0, 3).map((issue) => `${issue.path.join('.')} ${issue.message}`).join(' ; ')}`);
  return parsed.data;
}

/** La clé d'une zone : l'emplacement du relevé sans son point (`ligne.1` → `ligne1`), qu'admet la clé d'une référence. */
export const catalogueZoneSlot = (slot: string): string => slot.replace('.', '');

const LABELS: Readonly<Record<string, string>> = {
  heure: 'Heure',
  date: 'Date',
  duree: 'Durée',
  saison: 'Saison',
  meteo: 'Météo',
  temperature: 'Température',
  lieu: 'Lieu',
  distance: 'Distance',
  evenement: 'Événement',
  sante: 'Santé',
  appareil: 'Appareil',
  batterie: 'Batterie',
  jeu: 'Jeu',
  musique: 'Musique',
  tension: 'Tension',
  moment: 'Moment',
  texte: 'Texte',
};

/** Ce qu'une valeur ordinaire de chaque donnée demande, au plus, quand la boîte le permet. */
const WANTED_LENGTH: Readonly<Record<string, number>> = {
  heure: 8,
  date: 20,
  duree: 12,
  saison: 12,
  meteo: 24,
  temperature: 8,
  lieu: 32,
  distance: 10,
  evenement: 30,
  sante: 16,
  appareil: 20,
  batterie: 6,
  jeu: 24,
  musique: 32,
  tension: 24,
  moment: 12,
  texte: 40,
};
const DEFAULT_WANTED_LENGTH = 24;

const L = STICKER_PACK_LIMITS;
type Box = StickerTextZone['box'];
const clamp = (value: number, low: number, high: number): number => Math.min(high, Math.max(low, value));

/** Deux lignes quand la boîte en loge deux à la plus petite taille : une longue valeur s'y coupe plutôt que de rapetisser. */
const linesIn = (height: number): number => (height >= Math.ceil(2 * L.minFontSize * STICKER_LINE_HEIGHT) ? 2 : 1);

/** Une police à graisse unique (`weight: null`) est une police d'affiche : la zone l'écrit grasse. */
function weightOf(font: string, fonts: CatalogueInstantIndexReading['fonts']): StickerTextWeight {
  const weight = fonts[font]?.weight ?? null;
  if (weight === null) return 'bold';
  return weight >= 800 ? 'black' : weight >= 600 ? 'bold' : 'regular';
}

const HEX = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i;

/** L'encre : la dernière couche peinte, son remplissage sinon son trait, en `#RRGGBB`. */
function inkOf(line: CatalogueInstantLine): string | null {
  const ink = line.layers.at(-1);
  const paint = ink?.fill ?? ink?.stroke ?? null;
  if (paint === null || !HEX.test(paint)) return null;
  const digits = paint.slice(1);
  const full = digits.length === 3 ? [...digits].map((digit) => digit + digit).join('') : digits;
  return `#${full.toUpperCase()}`;
}

/** Une ligne qu'une zone écrit seule : ni part de valeur, ni forme d'heure, ni texte réparti sur plusieurs lignes. */
const isSingle = (line: CatalogueInstantLine): boolean => line.part === null && line.form === undefined && (line.flow === undefined || line.flow.widths.length === 1);

type Placed = Omit<StickerTextZone, 'maxLength'>;
type Written = CatalogueInstantLine & { readonly slot: string };

/**
 * La ligne posée sur la toile. La mise en page partagée écrit une ligne seule au milieu de sa boîte, sa
 * ligne de base à `STICKER_TEXT_BASELINE` de la taille sous le haut de la ligne : le centre de la boîte est
 * donc ce point de la ligne, transformé vers le dessin, puis vers la toile. Une boîte d'une seule ligne loge
 * au moins autant de « M » que son texte a de lettres, à la plus petite taille : sa valeur par défaut reste
 * admise quand la ligne dessinée est étroite (« respire » sous un cadran, #23531).
 */
function placed(line: Written, index: CatalogueInstantIndexReading, ceiling: number = L.maxFontSize): Placed | null {
  const [a, b, c, d, e, f] = line.m;
  const scale = Math.hypot(a, b);
  const toCanvas = L.canvas / index.box;
  const maxFontSize = clamp(Math.round(line.size * scale * toCanvas), L.minFontSize, ceiling);
  const weight = weightOf(line.font, index.fonts);
  const font = isStickerZoneFont(line.font) ? line.font : undefined;
  const color = inkOf(line);
  const slot = catalogueZoneSlot(line.slot);
  const rotation = Math.round((Math.atan2(b, a) * 1800) / Math.PI) / 10;
  if (color === null || !STICKER_SLOT_PATTERN.test(slot) || Math.abs(rotation) > L.maxZoneRotation) return null;
  const middle = line.y - (STICKER_TEXT_BASELINE - STICKER_LINE_HEIGHT / 2) * line.size;
  const centreX = (a * line.x + c * middle + e) * toCanvas;
  const centreY = (b * line.x + d * middle + f) * toCanvas;
  const height = clamp(Math.ceil(maxFontSize * STICKER_LINE_HEIGHT), L.minZoneEdge, L.canvas);
  const room = linesIn(height) === 1 ? stickerTextWidth(longestStickerText({ maxLength: line.text.length }), L.minFontSize, weight, font) : 0;
  const width = clamp(Math.ceil(Math.max(line.w * scale * toCanvas, stickerTextWidth(line.text, maxFontSize, weight, font), room)), L.minZoneEdge, L.canvas);
  return {
    slot,
    label: LABELS[line.datum] ?? 'Texte',
    box: { x: clamp(Math.round(centreX - width / 2), 0, L.canvas - width), y: clamp(Math.round(centreY - height / 2), 0, L.canvas - height), width, height },
    defaultText: line.text,
    maxLines: linesIn(height),
    minFontSize: L.minFontSize,
    maxFontSize,
    color,
    weight,
    align: 'center',
    ...(rotation === 0 ? {} : { rotation }),
    ...(font === undefined ? {} : { font }),
  };
}

const S = STICKER_ZONE_SPLIT_LIMITS;

/** Les lignes d'un emplacement réparti dans l'ordre de leurs parts, la règle qui les répartit et la valeur qu'elles écrivent ensemble. */
type Spread = { readonly lines: readonly Written[]; readonly split: (pieces: readonly Placed[]) => StickerZoneSplit; readonly value: string };

const ranked = (lines: readonly Written[], rank: (line: Written) => number | undefined): readonly Written[] | null => {
  const ordered = [...lines].sort((left, right) => (rank(left) ?? -1) - (rank(right) ?? -1));
  return ordered.every((line, i) => rank(line) === i) ? ordered : null;
};

const pieceOf = (zone: Placed): StickerZonePiece => ({ box: zone.box, maxFontSize: zone.maxFontSize });

/**
 * Comment les lignes d'un même emplacement se répartissent la valeur, dans la règle que le relevé y a lue :
 * toutes un texte réparti (`flow`), toutes une part au même séparateur (`part`), ou toutes une heure en
 * gabarit de chiffres (`form`) ; `null` pour un mélange, une heure en toutes lettres, ou trop de lignes.
 */
function spreadOf(lines: readonly Written[]): Spread | null {
  const count = lines.length;
  if (count < S.minPieces || count > S.maxPieces) return null;
  const [first] = lines;
  if (lines.every((line) => line.flow !== undefined && line.flow.widths.length === count)) {
    const ordered = ranked(lines, (line) => line.flow?.index);
    return ordered === null ? null : { lines: ordered, value: ordered.map((line) => line.text).join(' '), split: (pieces) => ({ by: 'mots', pieces: pieces.map(pieceOf) }) };
  }
  const separator = first?.part?.separator;
  if (separator !== undefined && separator.trim() !== '' && separator.length <= S.maxSeparatorLength && lines.every((line) => line.part?.separator === separator)) {
    const ordered = ranked(lines, (line) => line.part?.index);
    return ordered === null ? null : { lines: ordered, value: ordered.map((line) => line.text).join(separator), split: (pieces) => ({ by: 'parts', separator, pieces: pieces.map(pieceOf) }) };
  }
  const forms = lines.flatMap((line) => (line.form === undefined || !isStickerZoneTemplate(line.form.template) || line.form.template.length > S.maxTemplateLength ? [] : [line.form]));
  if (forms.length !== count || forms.some((form) => form.value !== forms[0]?.value)) return null;
  return {
    lines,
    value: forms[0]?.value ?? '',
    split: (pieces) => ({ by: 'heure', pieces: pieces.map((piece, i) => ({ ...pieceOf(piece), template: (forms[i] as (typeof forms)[number]).template })) }),
  };
}

const union = (boxes: readonly Box[]): Box => {
  const x = Math.min(...boxes.map((box) => box.x));
  const y = Math.min(...boxes.map((box) => box.y));
  return { x, y, width: Math.max(...boxes.map((box) => box.x + box.width)) - x, height: Math.max(...boxes.map((box) => box.y + box.height)) - y };
};

/**
 * L'emplacement écrit en plusieurs lignes : UNE zone, dont la boîte contient celles de ses lignes. Chaque
 * ligne y devient un morceau, à sa place et à sa taille ; la zone garde la plus petite pour un client qui
 * l'écrit entière. Des lignes d'encre, de police ou d'inclinaison différentes ne font pas une zone.
 */
function pieced(lines: readonly Written[], index: CatalogueInstantIndexReading): Placed | null {
  const spread = spreadOf(lines);
  if (spread === null) return null;
  const pieces = spread.lines.map((line) => placed(line, index, S.maxFontSize));
  if (pieces.some((piece) => piece === null)) return null;
  const [first, ...rest] = pieces as readonly Placed[];
  if (first === undefined || rest.some((piece) => piece.color !== first.color || piece.font !== first.font || piece.weight !== first.weight || piece.rotation !== first.rotation)) return null;
  const box = union([first, ...rest].map((piece) => piece.box));
  return {
    ...first,
    box,
    defaultText: spread.value,
    maxLines: linesIn(box.height),
    maxFontSize: Math.min(L.maxFontSize, ...[first, ...rest].map((piece) => piece.maxFontSize)),
    split: spread.split([first, ...rest]),
  };
}

const contains = (outer: Box, inner: Box): boolean =>
  inner.x >= outer.x && inner.y >= outer.y && inner.x + inner.width <= outer.x + outer.width && inner.y + inner.height <= outer.y + outer.height;

/** Une zone à morceaux que la séparation a rognée ne contient plus ses morceaux : elle ne s'écrit pas. */
const holdsItsPieces = (zone: Placed): boolean => zone.split === undefined || zone.split.pieces.every((piece) => contains(zone.box, piece.box));

/** Le texte par défaut s'écrit dans chacune des boîtes de la zone, morceaux compris : le dessin se refait tel quel. */
const writesItsDefault = (zone: StickerTextZone): boolean => stickerZoneWritten(zone, zone.defaultText).every((writing) => fitStickerText(writing.text, writing.zone) !== null);

/** La plus longue valeur que la zone loge entière, jusqu'à ce que sa donnée demande ; jamais sous son texte. */
function withLength(zone: Placed, datum: string): StickerTextZone | null {
  const text = zone.defaultText.trim();
  if (text === '' || zone.defaultText.length > L.maxTextLength || fitStickerText(zone.defaultText, zone) === null) return null;
  const wanted = Math.max(zone.defaultText.length, Math.min(WANTED_LENGTH[datum] ?? DEFAULT_WANTED_LENGTH, L.maxTextLength));
  const lengths = Array.from({ length: wanted - zone.defaultText.length + 1 }, (_, i) => wanted - i);
  const maxLength = lengths.find((length) => fitStickerText(longestStickerText({ maxLength: length }), zone) !== null);
  return maxLength === undefined ? null : { ...zone, maxLength };
}

const overlaps = (left: Box, right: Box): boolean =>
  left.x < right.x + right.width && right.x < left.x + left.width && left.y < right.y + right.height && right.y < left.y + left.height;

/** La zone dans une boîte plus petite : sa taille la plus grande tient dans la hauteur qui lui reste. */
const within = (zone: Placed, box: Box): Placed => ({
  ...zone,
  box,
  maxLines: linesIn(box.height),
  maxFontSize: clamp(Math.min(zone.maxFontSize, Math.floor(box.height / STICKER_LINE_HEIGHT)), L.minFontSize, L.maxFontSize),
});

/**
 * Deux lignes voisines dont les boîtes se recouvrent (deux mots serrés l'un sous l'autre, deux mots côte à
 * côte) se partagent l'écart de leurs centres au prorata de leur taille, sur l'axe où elles se recouvrent le
 * moins : une grande valeur garde la place que le dessin lui donne. Une petite étiquette serrée contre une
 * grande valeur garde au moins le côté minimal quand la grande peut le lui céder (#23531).
 */
function apart(first: Placed, second: Placed): readonly [Placed, Placed] {
  const a = first.box;
  const b = second.box;
  const across = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
  const down = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  const vertical = across >= down;
  const start = (box: Box): number => (vertical ? box.y : box.x);
  const length = (box: Box): number => (vertical ? box.height : box.width);
  const centre = (box: Box): number => start(box) + length(box) / 2;
  const firstLeads = centre(a) <= centre(b);
  const [lead, trail] = firstLeads ? [a, b] : [b, a];
  const share = Math.round(centre(lead) + ((centre(trail) - centre(lead)) * length(lead)) / (length(lead) + length(trail)));
  const low = start(lead) + L.minZoneEdge;
  const high = start(trail) + length(trail) - L.minZoneEdge;
  const cut = low <= high ? clamp(share, low, high) : share;
  const leading = vertical ? { ...lead, height: cut - lead.y } : { ...lead, width: cut - lead.x };
  const trailing = vertical ? { ...trail, y: cut, height: trail.y + trail.height - cut } : { ...trail, x: cut, width: trail.x + trail.width - cut };
  return firstLeads ? [within(first, leading), within(second, trailing)] : [within(first, trailing), within(second, leading)];
}

/** Les zones séparées deux à deux ; `null` si une boîte n'y garde pas le côté minimal. */
function separated(zones: readonly Placed[], rounds: number = L.maxZones): readonly Placed[] | null {
  const pairs = zones.flatMap((zone, i) => zones.slice(0, i).flatMap((other, j) => (overlaps(zone.box, other.box) ? [[j, i] as const] : [])));
  const [pair] = pairs;
  if (pair === undefined) return zones.every((zone) => zone.box.width >= L.minZoneEdge && zone.box.height >= L.minZoneEdge) ? zones : null;
  if (rounds === 0) return null;
  const [j, i] = pair;
  const [left, right] = apart(zones[j] as Placed, zones[i] as Placed);
  return separated(zones.map((zone, k) => (k === j ? left : k === i ? right : zone)), rounds - 1);
}

/**
 * Les zones d'un dessin du relevé, une par emplacement, dans l'ordre des emplacements ; `null` quand le
 * dessin écrit une donnée qu'une zone ne sait pas écrire : il reste alors entier, avec son exemple.
 */
export function catalogueInstantZones(instant: CatalogueInstantReading, index: CatalogueInstantIndexReading): readonly StickerTextZone[] | null {
  if (instant.clock !== undefined || instant.display !== undefined) return null;
  const written: readonly Written[] = instant.lines.flatMap((line) => (line.slot === null ? [] : [{ ...line, slot: line.slot }]));
  const slots = [...new Set(written.map((line) => line.slot))].sort();
  if (written.length === 0 || slots.length > L.maxZones) return null;
  const groups = slots.map((slot) => written.filter((line) => line.slot === slot));
  const placedZones = groups.map(([line, ...others]) => (line !== undefined && others.length === 0 && isSingle(line) ? placed(line, index) : pieced([...(line === undefined ? [] : [line]), ...others], index)));
  if (placedZones.some((zone) => zone === null)) return null;
  const apartZones = separated(placedZones as readonly Placed[]);
  if (apartZones === null || !apartZones.every(holdsItsPieces)) return null;
  const zones = apartZones.map((zone, i) => withLength(zone, (groups[i]?.[0] as Written).datum));
  if (zones.some((zone) => zone === null)) return null;
  return (zones as readonly StickerTextZone[]).every(writesItsDefault) ? (zones as readonly StickerTextZone[]) : null;
}

type Shelves = Readonly<Record<string, Readonly<Record<string, unknown>>>>;

/** Les dossiers du catalogue écrits en sept langues (`drawnIn`), et leurs langues, celle d'écriture en tête. */
const WRITTEN_DIRS: ReadonlyMap<string, readonly string[]> = new Map(STICKER_CATALOGUE_PACKS.flatMap((pack) => ('drawnIn' in pack ? [[pack.dir, pack.drawnIn] as const] : [])));

/** L'empreinte du SVG qu'un film a tourné : la première colonne de son entrée d'index ; `null` si illisible. */
const drawingOf = (entry: unknown): string | null => (Array.isArray(entry) && typeof entry[0] === 'string' ? entry[0] : null);

/**
 * Un dessin d'un pack écrit est-il LE MÊME dans chacune de ses langues (#24037) ? Le socle d'un pack moqueur ne porte
 * aucun mot figé : son film sans donnée, tourné sur l'original, vaut alors pour toutes. Une langue sans film, ou dont
 * le film a tourné un autre SVG, n'est pas prouvée identique.
 */
function drawnAlikeInEveryLanguage(films: Shelves, dir: string, name: string, languages: readonly string[]): boolean {
  const original = drawingOf(films[dir]?.[name]);
  return original !== null && languages.slice(1).every((language) => drawingOf(films[`${dir}/${language}`]?.[name]) === original);
}

/**
 * Les Instants du catalogue qui écrivent par zones, par identifiant de sticker (`<dossier>.<nom>`), dans
 * l'ordre des identifiants : ceux dont le relevé se projette en zones, qui ont un film au catalogue (`films`,
 * que la toile de 512 convertit) ET un film sans donnée (`blank`, celui qui le remplace). Dans un dossier écrit
 * en sept langues (`written`), le film sans donnée n'existe que dans la langue d'écriture : seul un dessin
 * identique dans chaque langue (sans mot figé, #24037) y écrit par zones.
 */
export function zonedCatalogueInstants(o: {
  readonly index: CatalogueInstantIndexReading;
  readonly films: Shelves;
  readonly blank: Shelves;
  readonly written?: ReadonlyMap<string, readonly string[]>;
}): ReadonlyMap<string, readonly StickerTextZone[]> {
  const written = o.written ?? WRITTEN_DIRS;
  return new Map(
    Object.keys(o.index.items)
      .sort()
      .flatMap((id) => {
        const dir = id.slice(0, id.indexOf('.'));
        const name = id.slice(id.indexOf('.') + 1);
        const instant = o.index.items[id] as CatalogueInstantReading;
        const languages = written.get(dir);
        if (languages !== undefined && !drawnAlikeInEveryLanguage(o.films, dir, name, languages)) return [];
        if (o.films[dir]?.[name] === undefined || o.blank[dir]?.[name] === undefined) return [];
        const zones = catalogueInstantZones(instant, o.index);
        return zones === null ? [] : [[id, zones] as const];
      }),
  );
}

const scaled = (m: StickerGaugeMatrix | undefined, k: number): StickerGaugeMatrix =>
  m === undefined ? [k, 0, 0, k, 0, 0] : [m[0] * k, m[1] * k, m[2] * k, m[3] * k, m[4] * k, m[5] * k];

/**
 * La jauge d'un dessin du relevé (#23532), sur la toile de 512 : sous la clé de sa zone (`ligne.1` →
 * `ligne1`), ses pièces dans le repère du relevé et sa matrice agrandie de la boîte du relevé à la toile.
 * Une jauge illisible, ou qui lit un emplacement sans zone (`slots`), ne passe pas.
 */
export function catalogueInstantGauges(instant: CatalogueInstantReading, index: CatalogueInstantIndexReading, slots: readonly string[]): readonly StickerGauge[] {
  if (instant.gauge === null || typeof instant.gauge !== 'object' || !('slot' in instant.gauge) || typeof instant.gauge.slot !== 'string') return [];
  const parsed = stickerGaugeSchema.safeParse({ ...instant.gauge, slot: catalogueZoneSlot(instant.gauge.slot) });
  if (!parsed.success || !slots.includes(parsed.data.slot)) return [];
  return [{ ...parsed.data, m: scaled(parsed.data.m, L.canvas / index.box) }];
}

/**
 * Les jauges des Instants du catalogue qui écrivent par zones, par identifiant de sticker. Le film sans donnée
 * d'un dessin à jauge n'a plus sa pièce graduée (`apps/web/scripts/catalogue-instants/blank.ts`) : une jauge
 * du relevé qui ne passe pas sur la toile arrête donc tout, plutôt qu'un dessin publié sans sa jauge.
 */
export function zonedCatalogueGauges(index: CatalogueInstantIndexReading, zoned: ReadonlyMap<string, readonly StickerTextZone[]>): ReadonlyMap<string, readonly StickerGauge[]> {
  return new Map(
    [...zoned].flatMap(([id, zones]) => {
      const instant = index.items[id];
      if (instant?.gauge === undefined) return [];
      const gauges = catalogueInstantGauges(instant, index, zones.map((zone) => zone.slot));
      if (gauges.length === 0) throw new Error(`${id} : sa jauge ne passe pas sur la toile de 512, et son film sans donnée n'a plus sa pièce graduée`);
      return [[id, gauges] as const];
    }),
  );
}
