/**
 * LA LOI DES MORCEAUX D'UNE ZONE (#23531) — lire une répartition, couper une
 * valeur, écrire chaque morceau. Les types sont dans `sticker-zone-split.ts`.
 *
 * 1. `readStickerZoneSplit` lit `split` à côté d'une zone, sans jamais refuser
 *    le manifeste : une répartition d'un genre inconnu, dont un morceau sort de
 *    la boîte de la zone, ou dont un gabarit nomme autre chose que les chiffres
 *    de l'heure, se RETIRE, et la zone écrit sa valeur entière, comme un client
 *    qui ne connaît pas les morceaux ;
 * 2. `stickerZonePieceTexts` coupe la valeur : par mots au plus près de la
 *    largeur de chaque morceau (la loi `catalogueInstantFlow` des Instants du
 *    catalogue), à son séparateur, ou dans les gabarits de l'heure ; `null`
 *    quand la valeur ne se coupe pas ainsi (un texte qui ne dit aucune heure) ;
 * 3. `stickerZoneWritten` rend ce que le lecteur écrit : une zone par morceau
 *    non vide, sur une ligne, à sa taille, dans le style de la zone — ou la zone
 *    entière quand la valeur ne se coupe pas.
 *
 * Miroir Swift : `StickerZoneSplit` (`packages/MeeshySDK/Sources/MeeshySDK/Stickers/Reference/StickerZoneSplit.swift`),
 * sur les vecteurs `fixtures/sticker-zone-split/`.
 */
import * as z from 'zod/mini';

import { catalogueInstantFlow } from './sticker-catalogue-instants.js';
import { catalogueInstantClockTime } from './sticker-clock-time.js';
import { STICKER_PACK_LIMITS, type StickerTextZone } from './sticker-pack.js';
import { STICKER_ZONE_SPLIT_LIMITS, STICKER_ZONE_TIME_TOKENS, type StickerZonePieceBox, type StickerZoneSplit } from './sticker-zone-split.js';

const L = STICKER_PACK_LIMITS;
const S = STICKER_ZONE_SPLIT_LIMITS;
const int = (min: number, max: number) => z.int().check(z.minimum(min), z.maximum(max));

const boxSchema = z.object({ x: int(0, L.canvas), y: int(0, L.canvas), width: int(L.minZoneEdge, L.canvas), height: int(L.minZoneEdge, L.canvas) });
const pieceSchema = z.object({ box: boxSchema, maxFontSize: int(L.minFontSize, S.maxFontSize) });
const timePieceSchema = z.object({ box: boxSchema, maxFontSize: int(L.minFontSize, S.maxFontSize), template: z.string().check(z.minLength(1), z.maxLength(S.maxTemplateLength)) });
const separatorSchema = z.string().check(z.minLength(1), z.maxLength(S.maxSeparatorLength), z.refine((separator) => separator.trim() !== ''));

const splitSchema = z.union([
  z.object({ by: z.literal('mots'), pieces: z.array(pieceSchema).check(z.minLength(S.minPieces), z.maxLength(S.maxPieces)) }),
  z.object({ by: z.literal('parts'), separator: separatorSchema, pieces: z.array(pieceSchema).check(z.minLength(S.minPieces), z.maxLength(S.maxPieces)) }),
  z.object({ by: z.literal('heure'), pieces: z.array(timePieceSchema).check(z.minLength(S.minPieces), z.maxLength(S.maxPieces)) }),
]);

const TOKEN = /\{([a-z]+)\}/g;
const TIME_TOKENS: ReadonlySet<string> = new Set(STICKER_ZONE_TIME_TOKENS);

/** Un gabarit d'heure : au moins un jeton, rien que des jetons connus (`{h}`, `{hh}`, `{mm}`), aucune accolade orpheline. */
export function isStickerZoneTemplate(template: string): boolean {
  const names = [...template.matchAll(TOKEN)].map((match) => match[1] as string);
  return names.length > 0 && names.every((name) => TIME_TOKENS.has(name)) && !/[{}]/.test(template.replace(TOKEN, ''));
}

const inside = (piece: StickerZonePieceBox, zone: StickerZonePieceBox): boolean =>
  piece.x >= zone.x && piece.y >= zone.y && piece.x + piece.width <= zone.x + zone.width && piece.y + piece.height <= zone.y + zone.height;

/**
 * La répartition d'une zone, lue au seuil ; `undefined` quand elle se retire. Les champs inconnus d'un morceau
 * se taisent, et ce que son genre n'emploie pas aussi (un gabarit sur des mots, un séparateur sur une heure).
 */
export function readStickerZoneSplit(value: unknown, zone: Pick<StickerTextZone, 'box' | 'minFontSize'>): StickerZoneSplit | undefined {
  const parsed = splitSchema.safeParse(value);
  if (!parsed.success) return undefined;
  const split: StickerZoneSplit = parsed.data;
  const held = split.pieces.every((piece) => inside(piece.box, zone.box) && piece.maxFontSize >= zone.minFontSize);
  const templates = split.by !== 'heure' || split.pieces.every((piece) => isStickerZoneTemplate(piece.template));
  return held && templates ? split : undefined;
}

const twoDigits = (n: number): string => String(n).padStart(2, '0');

/** Les parts d'une valeur, une par morceau dans l'ordre ; `null` quand la valeur s'écrit entière dans la zone. */
export function stickerZonePieceTexts(split: StickerZoneSplit, value: string): readonly string[] | null {
  const trimmed = value.trim();
  if (trimmed === '') return null;
  switch (split.by) {
    case 'mots':
      return catalogueInstantFlow(trimmed, split.pieces.map((piece) => piece.box.width));
    case 'parts': {
      const parts = trimmed.split(split.separator);
      return parts.length < split.pieces.length ? null : split.pieces.map((_, i) => (parts[i] as string).trim());
    }
    case 'heure': {
      const time = catalogueInstantClockTime(trimmed);
      if (time === null) return null;
      const tokens: Readonly<Record<string, string>> = { h: String(time.hours), hh: twoDigits(time.hours), mm: twoDigits(time.minutes) };
      return split.pieces.map((piece) => piece.template.replace(TOKEN, (whole, name: string) => tokens[name] ?? whole).replace(/\s+/gu, ' ').trim());
    }
  }
}

/** Ce que le lecteur écrit : une boîte et son texte, mis en page par la loi commune (`layoutStickerText`). */
export type StickerZoneWriting = { readonly zone: StickerTextZone; readonly text: string };

/**
 * Ce qu'une zone écrit pour cette valeur : un morceau par part non vide, sur une ligne, à sa taille, dans le
 * style de la zone (couleur, graisse, police, inclinaison autour du centre du morceau) ; la zone entière quand
 * elle n'a pas de morceaux ou que la valeur ne se coupe pas ; rien pour une valeur blanche.
 */
export function stickerZoneWritten(zone: StickerTextZone, value: string): readonly StickerZoneWriting[] {
  if (value.trim() === '') return [];
  const { split, ...plain } = zone;
  const texts = split === undefined ? null : stickerZonePieceTexts(split, value);
  if (split === undefined || texts === null) return [{ zone: plain, text: value }];
  return split.pieces.flatMap((piece, i) => {
    const text = texts[i] ?? '';
    return text === '' ? [] : [{ zone: { ...plain, box: piece.box, maxFontSize: piece.maxFontSize, maxLines: 1 }, text }];
  });
}
