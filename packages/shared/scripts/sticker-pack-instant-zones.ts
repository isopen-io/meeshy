/**
 * Les zones de texte des Instants de Mee et de Meo (#23144, lot C2b), tirées de l'index MESURÉ
 * qu'`apps/web/scripts/mee-ios-instants.ts` génère pour iOS (`MeeInstantCatalog+Index.swift`).
 *
 * L'index mesure dans la boîte de vue du dessin (`viewBox` −8 −8 216 216) ; une zone se pose sur la toile
 * de 512 du sticker gardé. Les films de C2a sont tournés SANS le bandeau ni les textes libres : la zone
 * rend au film ce que le dessin d'aujourd'hui écrit par-dessus.
 *
 *   - le BANDEAU (`band`) : une ligne pour sa valeur principale, une seconde, plus petite, pour sa valeur
 *     secondaire — la mesure de `band()` (`apps/web/src/lib/mee/kit.ts`) ;
 *   - un TEXTE LIBRE (`texts`) : centré sur son ancre, aussi large que le dessin le lui permet, à la
 *     taille mesurée.
 *
 * Une zone ne se pose que sur une valeur que l'Instant remplit par défaut : un texte de zone n'est jamais
 * vide, et une valeur facultative ne s'y exprime pas encore.
 */
import { STICKER_LINE_HEIGHT, STICKER_PACK_LIMITS, type StickerTextWeight, type StickerTextZone } from '../types/sticker-pack.js';

export type MeeInstantSlot = 'message' | 'place' | 'time' | 'weather';

export type MeeInstantBand = { readonly main: MeeInstantSlot; readonly sub: MeeInstantSlot | null; readonly ink: string };

export type MeeInstantText = {
  readonly slot: MeeInstantSlot;
  readonly x: number;
  readonly y: number;
  readonly scale: number;
  readonly weight: number;
  readonly fill: string;
  /** La taille du texte court, la plus grande de son échelle. */
  readonly size: number;
  /** Le nombre de caractères au-delà duquel le dessin coupe ; `null` s'il ne coupe pas. */
  readonly max: number | null;
};

export type MeeInstant = {
  readonly id: string;
  readonly defaults: Readonly<Partial<Record<MeeInstantSlot, string>>>;
  readonly band: MeeInstantBand | null;
  readonly texts: readonly MeeInstantText[];
};

const SLOTS: readonly MeeInstantSlot[] = ['message', 'place', 'time', 'weather'];
const LABELS: Readonly<Record<MeeInstantSlot, string>> = { message: 'Message', place: 'Lieu', time: 'Heure', weather: 'Météo' };

const STRING = String.raw`"(?:[^"\\]|\\.)*"`;
const NUMBER = String.raw`-?\d+(?:\.\d+)?`;
const HEX = String.raw`0x([0-9A-F]{6})`;
const LINE = new RegExp(
  String.raw`^\s*MeeInstant\(id: (${STRING}), kind: \.\w+, title: ${STRING}, emoji: ${STRING}, animated: (?:true|false), slots: \[[^\]]*\], defaults: \[((?:\.\w+: ${STRING}(?:, )?)*|:)\], band: (nil|\.init\(main: \.(\w+), sub: (?:nil|\.(\w+)), fill: ${HEX}, ink: ${HEX}, stroke: ${HEX}\)), texts: \[(.*)\]\),$`,
);
const DEFAULT = new RegExp(String.raw`\.(\w+): (${STRING})`, 'g');
const TEXT = new RegExp(
  String.raw`\.init\(slot: \.(\w+), x: (${NUMBER}), y: (${NUMBER}), rotation: 0, scale: (${NUMBER}), anchor: \.middle, weight: (\d+), fill: ${HEX}, opacity: ${NUMBER}, sizes: \[\.init\(from: 1, size: (${NUMBER})\)(?:, \.init\(from: \d+, size: ${NUMBER}\))*\], max: (nil|\d+)\)`,
  'g',
);

const slotOf = (name: string | undefined, line: string): MeeInstantSlot => {
  const slot = SLOTS.find((candidate) => candidate === name);
  if (slot === undefined) throw new Error(`valeur inconnue « ${String(name)} » : ${line}`);
  return slot;
};

function textsOf(body: string, line: string): readonly MeeInstantText[] {
  const texts = [...body.matchAll(TEXT)].map((match) => ({
    slot: slotOf(match[1], line),
    x: Number(match[2]),
    y: Number(match[3]),
    scale: Number(match[4]),
    weight: Number(match[5]),
    fill: `#${match[6] ?? ''}`,
    size: Number(match[7]),
    max: match[8] === 'nil' ? null : Number(match[8]),
  }));
  const rebuilt = [...body.matchAll(TEXT)].map((match) => match[0]).join(', ');
  if (rebuilt !== body) throw new Error(`texte libre illisible (rotation, ancre ou échelle inattendue) : ${line}`);
  return texts;
}

function instantOf(line: string): MeeInstant {
  const match = LINE.exec(line);
  if (match === null) throw new Error(`ligne d'Instant illisible : ${line}`);
  const [, id = '', defaults = '', band = '', main, sub, , ink = '', , texts = ''] = match;
  return {
    id: JSON.parse(id) as string,
    defaults: Object.fromEntries([...defaults.matchAll(DEFAULT)].map((pair) => [slotOf(pair[1], line), JSON.parse(pair[2] ?? '""') as string])),
    band: band === 'nil' ? null : { main: slotOf(main, line), sub: sub === undefined ? null : slotOf(sub, line), ink: `#${ink}` },
    texts: textsOf(texts, line),
  };
}

/** Les Instants de l'index Swift, tous ou rien : une ligne qui ne se lit pas arrête tout, et l'index en compte cent. */
export function parseMeeInstantIndex(source: string): readonly MeeInstant[] {
  const lines = source.split('\n').filter((line) => /^\s*MeeInstant\(/.test(line));
  const instants = lines.map(instantOf);
  if (instants.length !== 100 || new Set(instants.map((instant) => instant.id)).size !== 100) throw new Error(`l'index des Instants en lit ${instants.length}, attendu cent, uniques`);
  return instants;
}

/** La toile du sticker gardé et l'échelle de la boîte de vue (216 unités, à partir de −8) vers elle. */
const CANVAS = 512;
const SCALE = CANVAS / 216;
const onCanvas = (value: number): number => (value + 8) * SCALE;
const MIN_FONT = 14;
const INK_WEIGHT = (weight: number): StickerTextWeight => (weight >= 800 ? 'black' : weight >= 600 ? 'bold' : 'regular');

/** Le bandeau mesuré par `band()` : sa ligne principale, et sa seconde ligne quand elle a une valeur. */
const BAND = {
  single: { box: { x: 60, y: 396, width: 392, height: 76 }, maxLines: 1, minFontSize: 18, maxFontSize: 45, maxLength: 20, weight: 'black' },
  main: { box: { x: 60, y: 372, width: 392, height: 56 }, maxLines: 1, minFontSize: 18, maxFontSize: 45, maxLength: 20, weight: 'black' },
  sub: { box: { x: 60, y: 428, width: 392, height: 46 }, maxLines: 2, minFontSize: 14, maxFontSize: 27, maxLength: 28, weight: 'bold' },
} as const;

type BandLine = (typeof BAND)[keyof typeof BAND];

const bandZone = (slot: MeeInstantSlot, text: string, line: BandLine, ink: string): StickerTextZone => ({
  slot,
  label: LABELS[slot],
  box: line.box,
  defaultText: text,
  maxLength: line.maxLength,
  maxLines: line.maxLines,
  minFontSize: line.minFontSize,
  maxFontSize: line.maxFontSize,
  color: ink.toUpperCase(),
  weight: line.weight,
  align: 'center',
});

function bandZones(band: MeeInstantBand, defaults: MeeInstant['defaults']): readonly StickerTextZone[] {
  const filled = [band.main, ...(band.sub === null ? [] : [band.sub])].flatMap((slot) => {
    const text = defaults[slot];
    return text === undefined ? [] : [{ slot, text }];
  });
  const [first, second] = filled;
  if (first === undefined) return [];
  if (second === undefined) return [bandZone(first.slot, first.text, BAND.single, band.ink)];
  return [bandZone(first.slot, first.text, BAND.main, band.ink), bandZone(second.slot, second.text, BAND.sub, band.ink)];
}

/** Ce qu'un texte libre accepte quand le dessin ne coupe pas : la longueur d'un message court. */
const UNCLIPPED_LENGTH = 30;
/** L'avance d'un « M », la plus large des lettres latines, et le surcroît d'une graisse « black ». */
const WIDEST_ADVANCE = 0.98 * 1.1;

function freeZone(text: MeeInstantText, defaultText: string): StickerTextZone {
  const maxLength = Math.max(text.max ?? UNCLIPPED_LENGTH, defaultText.length);
  const width = Math.floor(2 * Math.min(text.x - 14, 186 - text.x) * SCALE);
  const maxFontSize = Math.max(MIN_FONT, Math.round(text.size * text.scale * SCALE));
  const perLine = Math.floor(width / (WIDEST_ADVANCE * MIN_FONT));
  const maxLines = Math.min(3, Math.max(1, Math.ceil(maxLength / perLine)));
  const height = Math.ceil(Math.max(STICKER_PACK_LIMITS.minZoneEdge, maxFontSize * STICKER_LINE_HEIGHT, maxLines * MIN_FONT * STICKER_LINE_HEIGHT));
  const middle = onCanvas(text.y) - 0.35 * maxFontSize;
  const y = Math.min(CANVAS - height, Math.max(0, Math.round(middle - height / 2)));
  return {
    slot: text.slot,
    label: LABELS[text.slot],
    box: { x: Math.round(onCanvas(text.x) - width / 2), y, width, height },
    defaultText,
    maxLength,
    maxLines,
    minFontSize: MIN_FONT,
    maxFontSize,
    color: text.fill.toUpperCase(),
    weight: INK_WEIGHT(text.weight),
    align: 'center',
  };
}

/** Les zones d'un Instant : son bandeau, ou ses textes libres, chacun sur une valeur remplie par défaut. */
export function meeInstantZones(instant: MeeInstant): readonly StickerTextZone[] {
  if (instant.band !== null) return bandZones(instant.band, instant.defaults);
  return instant.texts.flatMap((text) => {
    const defaultText = instant.defaults[text.slot];
    return defaultText === undefined ? [] : [freeZone(text, defaultText)];
  });
}
