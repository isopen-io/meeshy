/**
 * Les zones de texte des Instants du CATALOGUE (#22816), tirées de la recette de chaque ligne que le dessin
 * écrit (`apps/web/public/stickers/catalogue/instants.json`, entré depuis l'atelier par `entrer-instants.mjs`).
 *
 * Un Instant du pack « Instants » est un dessin à trois champs (haut, grand, petit). Chaque LIGNE dessinée
 * compose un ou plusieurs champs (`de`, joints par `sep`) ; `ecrit` dit quel champ de la bande
 * (`STICKER_INSTANT_FIELDS`) écrit chaque champ du dessin, ou `null` quand la donnée le rendrait faux.
 *
 *   - une ligne dont tous les champs sont écrits par la MÊME donnée devient une zone : sa clé est ce champ de
 *     la bande, sa boîte, sa taille, sa couleur et son alignement viennent de la ligne dessinée, sa graisse
 *     de sa police ;
 *   - une ligne dont tous les champs sont effacés (`null`) disparaît, sans zone ;
 *   - une ligne qui mêle une donnée écrite et un texte figé reste dessinée : une zone n'a pas de gabarit.
 *
 * Le film PUBLIÉ est tourné sans les lignes que la zone écrit ou efface (`catalogueInstantErasedGroups`) : la
 * zone rend au film ce que le dessin d'aujourd'hui écrit, comme pour les Instants de Mee
 * (`sticker-pack-instant-zones.ts`). Le film du catalogue, que lisent les anciens clients, garde son exemple.
 *
 * Une zone se pose sur la toile de 512 du sticker gardé ; la recette mesure dans la boîte de vue du dessin,
 * que le film reprend telle quelle. La loi est pure : le générateur des packs et la conversion vers la toile
 * de 512 (`apps/web/scripts/sticker-rescale`) lisent le fichier, chacun de son côté.
 */
import * as z from 'zod/mini';
import {
  STICKER_LINE_HEIGHT,
  STICKER_PACK_LIMITS,
  fitStickerText,
  longestStickerText,
  type StickerTextAlign,
  type StickerTextWeight,
  type StickerTextZone,
} from '../types/sticker-pack.js';
import { STICKER_INSTANT_FIELDS, type StickerInstantField } from '../types/sticker-instant-tabs.js';

const DRAWN_FIELDS = ['top', 'big', 'small'] as const;
type DrawnField = (typeof DRAWN_FIELDS)[number];

const FONTS = ['baloo', 'bebas', 'bungee', 'cap', 'caveat', 'fredoka', 'lalezar', 'mono', 'orbitron', 'pacifico', 'tilt', 'type'] as const;
type Font = (typeof FONTS)[number];

const champSchema = z.object({
  t: z.number().check(z.int(), z.gte(0)),
  de: z.array(z.enum(DRAWN_FIELDS)).check(z.minLength(1)),
  font: z.enum(FONTS),
  size: z.number().check(z.positive()),
  x: z.number(),
  cy: z.number(),
  maxW: z.number().check(z.positive()),
  anchor: z.optional(z.enum(['start', 'middle', 'end'])),
  kind: z.optional(z.enum(['ligne', 'lignes', 'arc'])),
  two: z.optional(z.number().check(z.positive())),
  sep: z.optional(z.string()),
  maj: z.optional(z.boolean()),
  couleur: z.string().check(z.regex(/^#[0-9A-F]{6}$/)),
});

const recipeSchema = z.object({
  type: z.string(),
  vue: z.object({ x: z.number(), y: z.number(), cote: z.number().check(z.positive()) }),
  exemple: z.object({ top: z.optional(z.string()), big: z.optional(z.string()), small: z.optional(z.string()) }),
  champs: z.array(champSchema),
  ecrit: z.partialRecord(z.enum(DRAWN_FIELDS), z.nullable(z.enum(STICKER_INSTANT_FIELDS))),
});

const fileSchema = z.object({ version: z.literal(1), instants: z.record(z.string(), recipeSchema) });

export type CatalogueInstantRecipe = z.infer<typeof recipeSchema>;
type Champ = CatalogueInstantRecipe['champs'][number];

/** Les recettes du fichier, par identifiant de sticker (`instants.<nom>`) ; un fichier qui ne se lit pas arrête tout. */
export function parseCatalogueInstants(value: unknown): ReadonlyMap<string, CatalogueInstantRecipe> {
  const parsed = fileSchema.safeParse(value);
  if (!parsed.success) throw new Error(`instants.json illisible : ${parsed.error.issues.slice(0, 3).map((issue) => `${issue.path.join('.')} ${issue.message}`).join(' ; ')}`);
  return new Map(Object.entries(parsed.data.instants));
}

const LABELS: Readonly<Record<StickerInstantField, string>> = {
  heure: 'Heure',
  date: 'Date',
  duree: 'Durée',
  saison: 'Saison',
  meteo: 'Météo',
  temperature: 'Température',
  lieu: 'Lieu',
  distance: 'Distance',
  pas: 'Pas',
  batterie: 'Batterie',
  appareil: 'Appareil',
  tension: 'Tension',
  moment: 'Moment',
  texte: 'Texte',
  reference: 'Référence',
};

/** Ce qu'une valeur ordinaire de chaque champ demande, au plus, quand la boîte le permet. */
const WANTED_LENGTH: Readonly<Record<StickerInstantField, number>> = {
  heure: 8,
  date: 20,
  duree: 12,
  saison: 12,
  meteo: 24,
  temperature: 8,
  lieu: 32,
  distance: 10,
  pas: 9,
  batterie: 6,
  appareil: 20,
  tension: 24,
  moment: 12,
  texte: 40,
  reference: 30,
};

const WEIGHT_OF_FONT: Readonly<Record<Font, StickerTextWeight>> = {
  baloo: 'black',
  bebas: 'bold',
  bungee: 'black',
  cap: 'bold',
  caveat: 'bold',
  fredoka: 'bold',
  lalezar: 'black',
  mono: 'regular',
  orbitron: 'black',
  pacifico: 'regular',
  tilt: 'regular',
  type: 'bold',
};

const ALIGN_OF_ANCHOR: Readonly<Record<NonNullable<Champ['anchor']>, StickerTextAlign>> = { start: 'start', middle: 'center', end: 'end' };

const CANVAS = STICKER_PACK_LIMITS.canvas;
const MIN_FONT = STICKER_PACK_LIMITS.minFontSize;

/** Le texte de l'exemple, composé comme la ligne le compose (`chaineDe` de l'atelier). */
const composedExample = (recipe: CatalogueInstantRecipe, champ: Champ): string => {
  const text = champ.de.map((field) => recipe.exemple[field] ?? '').filter((part) => part !== '').join(champ.sep ?? '');
  return champ.maj === true ? text.toUpperCase() : text;
};

const writtenBy = (recipe: CatalogueInstantRecipe, field: DrawnField): StickerInstantField | null | undefined => recipe.ecrit[field];

/** La donnée qui écrit TOUTE la ligne ; `undefined` si un de ses champs reste figé ou que deux données s'y mêlent. */
function lineField(recipe: CatalogueInstantRecipe, champ: Champ): StickerInstantField | undefined {
  const fields = champ.de.map((field) => writtenBy(recipe, field));
  const [first] = fields;
  if (first === undefined || first === null) return undefined;
  return fields.every((field) => field === first) ? first : undefined;
}

const isErased = (recipe: CatalogueInstantRecipe, champ: Champ): boolean => champ.de.every((field) => writtenBy(recipe, field) === null);

const clamp = (value: number, low: number, high: number): number => Math.min(high, Math.max(low, value));

type Placed = Omit<StickerTextZone, 'maxLength'>;

/**
 * Une ligne posée sur la toile, avant que ses voisines ne bornent sa hauteur : le centre vertical du dessin
 * (la recette pose la ligne de base à `cy` + la moitié de la hauteur de capitale, donc la lettre est centrée
 * sur `cy`), la hauteur d'UNE ligne à la taille dessinée, et celle que demanderait la ligne coupée en deux.
 */
type Line = { readonly t: number; readonly zone: Placed; readonly center: number; readonly single: number; readonly wanted: number };

function lineOf(recipe: CatalogueInstantRecipe, champ: Champ, slot: StickerInstantField): Line {
  const scale = CANVAS / recipe.vue.cote;
  const maxFontSize = clamp(Math.round(champ.size * scale), MIN_FONT, STICKER_PACK_LIMITS.maxFontSize);
  const twoLines = champ.kind === 'lignes';
  const single = Math.max(STICKER_PACK_LIMITS.minZoneEdge, Math.ceil(maxFontSize * STICKER_LINE_HEIGHT));
  const wanted = twoLines ? Math.max(single, Math.ceil(2 * (champ.two ?? 0.5) * maxFontSize * STICKER_LINE_HEIGHT)) : single;
  const width = clamp(Math.round(champ.maxW * scale), STICKER_PACK_LIMITS.minZoneEdge, CANVAS);
  const anchor = champ.anchor ?? 'middle';
  const x = (champ.x - recipe.vue.x) * scale;
  const left = anchor === 'start' ? x : anchor === 'end' ? x - width : x - width / 2;
  return {
    t: champ.t,
    center: (champ.cy - recipe.vue.y) * scale,
    single,
    wanted,
    zone: {
      slot,
      label: LABELS[slot],
      box: { x: clamp(Math.round(left), 0, CANVAS - width), y: 0, width, height: single },
      defaultText: composedExample(recipe, champ),
      maxLines: twoLines ? 2 : 1,
      minFontSize: MIN_FONT,
      maxFontSize,
      color: champ.couleur,
      weight: WEIGHT_OF_FONT[champ.font],
      align: ALIGN_OF_ANCHOR[anchor],
    },
  };
}

const sharesColumn = (a: Line, b: Line): boolean => a.zone.box.x < b.zone.box.x + b.zone.box.width && b.zone.box.x < a.zone.box.x + a.zone.box.width;

/**
 * La frontière entre deux lignes voisines : l'écart de leurs centres se partage au prorata de la hauteur d'une
 * ligne de chacune, si bien qu'une grande valeur garde la place que le dessin lui donne.
 */
const boundary = (above: Line, below: Line): number => above.center + ((below.center - above.center) * above.single) / (above.single + below.single);

/** Chaque ligne prend la hauteur qu'elle demande, bornée par ses voisines de colonne ; elle ne chevauche jamais. */
function framed(lines: readonly Line[]): readonly (Line & { readonly top: number; readonly bottom: number })[] {
  return lines.map((line) => {
    const neighbours = lines.filter((other) => other !== line && sharesColumn(line, other));
    const ceiling = Math.max(0, ...neighbours.filter((other) => other.center < line.center).map((other) => Math.ceil(boundary(other, line))));
    const floor = Math.min(CANVAS, ...neighbours.filter((other) => other.center >= line.center).map((other) => Math.floor(boundary(line, other))));
    const top = Math.max(ceiling, Math.round(line.center - line.wanted / 2));
    const bottom = Math.min(floor, top + line.wanted);
    return { ...line, top, bottom };
  });
}

/** La plus longue valeur que la zone loge entière, jusqu'à ce que son champ demande ; jamais sous son exemple. */
function withLength(zone: Placed): StickerTextZone | undefined {
  const wanted = Math.max(zone.defaultText.length, Math.min(WANTED_LENGTH[zone.slot as StickerInstantField], STICKER_PACK_LIMITS.maxTextLength));
  const lengths = Array.from({ length: wanted - zone.defaultText.length + 1 }, (_, i) => wanted - i);
  const maxLength = lengths.find((length) => fitStickerText(longestStickerText({ maxLength: length }), zone) !== null);
  if (maxLength === undefined || fitStickerText(zone.defaultText, zone) === null) return undefined;
  return { ...zone, maxLength };
}

type Zoned = { readonly t: number; readonly zone: StickerTextZone };

/** Les lignes qui deviennent des zones, avec l'indice de leur groupe dans le film. */
function zonedLines(recipe: CatalogueInstantRecipe): readonly Zoned[] {
  const lines = recipe.champs.flatMap((champ) => {
    const slot = champ.kind === 'arc' ? undefined : lineField(recipe, champ);
    return slot === undefined ? [] : [lineOf(recipe, champ, slot)];
  });
  const unique = lines.filter((line, i) => lines.findIndex((other) => other.zone.slot === line.zone.slot) === i).slice(0, STICKER_PACK_LIMITS.maxZones);
  return framed(unique).flatMap(({ t, zone, top, bottom }) => {
    const height = bottom - top;
    if (height < STICKER_PACK_LIMITS.minZoneEdge) return [];
    const sized = withLength({ ...zone, box: { ...zone.box, y: clamp(top, 0, CANVAS - height), height } });
    return sized === undefined ? [] : [{ t, zone: sized }];
  });
}

/** Les zones d'un Instant du catalogue, dans l'ordre de ses lignes : trois au plus, une par donnée. */
export function catalogueInstantZones(recipe: CatalogueInstantRecipe): readonly StickerTextZone[] {
  return zonedLines(recipe).map(({ zone }) => zone);
}

/** Les groupes du film (`t:<i>`) que le film PUBLIÉ ne dessine plus : ceux que les zones écrivent, et ceux qu'une donnée efface. */
export function catalogueInstantErasedGroups(recipe: CatalogueInstantRecipe): readonly string[] {
  const zoned = new Set(zonedLines(recipe).map(({ t }) => t));
  return recipe.champs.filter((champ) => zoned.has(champ.t) || isErased(recipe, champ)).map((champ) => `t:${champ.t}`);
}
