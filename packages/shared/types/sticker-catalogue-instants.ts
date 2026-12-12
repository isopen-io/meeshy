/**
 * LES INSTANTS DU CATALOGUE ÉCRIVENT LEUR DONNÉE DANS LEUR STYLE (#23436).
 *
 * Les dessins du catalogue ont été livrés avec leur texte vectorisé (#22809).
 * Le relevé (`apps/web/scripts/catalogue-instants.ts`, #23589) a relu chacune
 * de leurs lignes : sa police, sa graisse, sa taille, sa ligne de base, son
 * interlettrage, ses couches de peinture (un halo, puis l'encre) et sa
 * transformation. Il a désigné celles qui portent la DONNÉE : les lignes que
 * nomme le titre du sticker, au plus trois emplacements.
 *
 * Le client joue le dessin SANS ces lignes, et les RÉÉCRIT avec la valeur
 * saisie, dans le même style. Une ligne fixe reste dans le dessin.
 *
 * Les emplacements voyagent sous `ligne.1`, `ligne.2`, `ligne.3`. Ces clés
 * sont neuves : un ancien client n'y lit rien et montre l'image jointe, qui
 * porte déjà la valeur saisie.
 *
 * Miroir Swift : `StickerCatalogueInstant`
 * (`packages/MeeshySDK/Sources/MeeshySDK/Stickers/StickerCatalogueInstant.swift`).
 */
import { STICKER_CATALOGUE_ROOT } from './sticker-catalogue';
import { STICKER_VIVANT_MAX_LENGTH } from './sticker-vivant';

export const STICKER_CATALOGUE_INSTANTS_PATH = `${STICKER_CATALOGUE_ROOT}/instants-lignes.json`;
export const STICKER_CATALOGUE_INSTANTS_VERSION = 1;
export const STICKER_CATALOGUE_LINE_PREFIX = 'ligne.';

/** Une couche de peinture d'une ligne, dans l'ordre du dessin : d'abord le halo, puis l'encre. */
export type CatalogueInstantLayer = {
  readonly fill: string | null;
  readonly stroke: string | null;
  /** L'épaisseur du trait, en unités du dessin ; 0 sans trait. */
  readonly sw: number;
  readonly opacity: number;
};

export type CatalogueInstantPart = { readonly separator: string; readonly index: number };

export type CatalogueInstantLine = {
  /** L'emplacement que la ligne écrit ; `null` pour une ligne fixe (restée dans le dessin). */
  readonly slot: string | null;
  /** La donnée que l'emplacement porte (`heure`, `date`, `texte`…). */
  readonly datum: string;
  /** Le texte du dessin : la valeur par défaut de l'emplacement. */
  readonly text: string;
  /** Une PARTIE de la valeur (les volets « 12 » et « 00 » de « 12:00 »). */
  readonly part: CatalogueInstantPart | null;
  /** La ligne est écrite en capitales : la valeur saisie l'est aussi, c'est son style. */
  readonly up: boolean;
  readonly font: string;
  readonly size: number;
  /** Le centre de la ligne et sa ligne de base, dans le repère de la ligne. */
  readonly x: number;
  readonly y: number;
  /** La largeur que la ligne occupait : la place que la valeur saisie peut prendre. */
  readonly w: number;
  readonly ls: number;
  /** La transformation du repère de la ligne vers celui du dessin (`a b c d e f`). */
  readonly m: readonly [number, number, number, number, number, number];
  readonly layers: readonly CatalogueInstantLayer[];
  /** L'empreinte du tracé qui dessinait la ligne : ce que le film sans donnée retire. */
  readonly pd: string;
};

export type CatalogueInstantFont = { readonly file: string; readonly weight: number | null };

export type CatalogueInstant = {
  /** L'empreinte du SVG relevé : un dessin changé depuis le relevé se relève. */
  readonly src: string;
  /** Les classes animées qui portent une donnée : figées dans le film, pour que le texte réécrit ne décroche pas de son support. */
  readonly freeze: readonly string[];
  readonly lines: readonly CatalogueInstantLine[];
};

export type CatalogueInstantIndex = {
  readonly v: number;
  /** Le côté du dessin : 240 pour tous les dessins du catalogue. */
  readonly box: number;
  readonly fonts: Readonly<Record<string, CatalogueInstantFont>>;
  readonly items: Readonly<Record<string, CatalogueInstant>>;
};

/** Les emplacements d'un dessin, dans l'ordre, chacun avec sa donnée et sa valeur par défaut. */
export function catalogueInstantSlots(instant: CatalogueInstant): readonly { readonly slot: string; readonly datum: string; readonly text: string }[] {
  return instant.lines.reduce<readonly { readonly slot: string; readonly datum: string; readonly text: string }[]>((slots, line) => {
    if (line.slot === null || slots.some((s) => s.slot === line.slot)) return slots;
    const parts = instant.lines.filter((l) => l.slot === line.slot);
    const text = line.part === null ? line.text : parts.map((p) => p.text).join(line.part.separator);
    return [...slots, { slot: line.slot, datum: line.datum, text }];
  }, []);
}

const clipped = (value: string, up: boolean): string => {
  const trimmed = up ? value.trim().toUpperCase() : value.trim();
  return [...trimmed].length <= STICKER_VIVANT_MAX_LENGTH ? trimmed : `${[...trimmed].slice(0, STICKER_VIVANT_MAX_LENGTH - 1).join('').trimEnd()}…`;
};

/** Ce qu'une ligne écrit : la valeur de son emplacement (ou sa partie), sinon le texte du dessin. */
export function catalogueInstantLineText(line: CatalogueInstantLine, slots: Readonly<Record<string, string>>): string {
  if (line.slot === null) return line.text;
  const value = slots[line.slot];
  if (value === undefined || value.trim() === '') return line.text;
  if (line.part === null) return clipped(value, line.up);
  const pieces = value.trim().split(line.part.separator);
  return pieces.length > line.part.index ? clipped(pieces[line.part.index] as string, line.up) : line.text;
}

/** Une valeur plus longue que le dessin rétrécit jusqu'à cette fraction de sa taille, puis se coupe. */
export const CATALOGUE_INSTANT_MIN_SCALE = 0.55;
/** La place qu'une valeur peut prendre au-delà de la largeur d'origine. */
export const CATALOGUE_INSTANT_SLACK = 1.15;

/**
 * La taille à laquelle écrire une valeur dont la largeur, à la taille du
 * dessin, est `natural` : la taille d'origine tant qu'elle tient, sinon ce qui
 * la fait tenir, jamais sous `CATALOGUE_INSTANT_MIN_SCALE`.
 */
export function catalogueInstantFittedSize(line: Pick<CatalogueInstantLine, 'size' | 'w'>, natural: number): number {
  const room = Math.max(line.w, 1) * CATALOGUE_INSTANT_SLACK;
  if (natural <= room) return line.size;
  return line.size * Math.max(CATALOGUE_INSTANT_MIN_SCALE, room / natural);
}
