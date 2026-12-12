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
import { STICKER_CATALOGUE_ROOT } from './sticker-catalogue.js';
import { STICKER_VIVANT_MAX_LENGTH } from './sticker-vivant.js';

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

/**
 * LA PART D'UN TEXTE RÉPARTI SUR PLUSIEURS LIGNES (#23609) : « Touche pas à /
 * mon frère ». La ligne écrit la part `index` du texte saisi, coupé entre deux
 * mots sur autant de lignes que `widths` en compte — leurs largeurs, dans
 * l'ordre du dessin. Chaque ligne porte les largeurs de toutes : elle se
 * réécrit seule.
 */
export type CatalogueInstantFlow = { readonly index: number; readonly widths: readonly number[] };

/**
 * LA FORME D'UNE LIGNE QUI ÉCRIT UNE HEURE autrement qu'en chiffres nus
 * (#23607) : « Dix-neuf / heures / moins le quart », « Il est 16 / h30! ».
 * Le gabarit dit où vont les morceaux de l'heure — `{h}` (16), `{hh}` (02),
 * `{mm}` (30), `{heure}` / `{Heure}` (dix-neuf), `{heures}` (heure, heures,
 * ou rien après midi et minuit), `{minutes}` / `{Minutes}` (et quart,
 * cinquante-trois, pile) — et `value` est l'heure du dessin.
 */
export type CatalogueInstantForm = { readonly template: string; readonly value: string };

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
  /** La forme de l'heure qu'elle écrit, si ce ne sont pas des chiffres nus. Un ancien client l'ignore et écrit la valeur saisie. */
  readonly form?: CatalogueInstantForm;
  /** Sa part du texte réparti, si le texte saisi court sur plusieurs lignes. Un ancien client l'ignore et écrit la valeur entière. */
  readonly flow?: CatalogueInstantFlow;
};

export type CatalogueInstantFont = { readonly file: string; readonly weight: number | null };

/** Une aiguille d'un cadran, telle que le dessin la peint : un polygone dans le repère du dessin. */
export type CatalogueInstantHand = {
  readonly unit: 'heure' | 'minute';
  /** L'angle où le dessin la pose, en degrés, dans le sens des aiguilles depuis midi. */
  readonly angle: number;
  readonly points: readonly (readonly [number, number])[];
  readonly layers: readonly CatalogueInstantLayer[];
  /** L'empreinte de son tracé : ce que le film sans donnée retire. */
  readonly pd: string;
};

/**
 * UN CADRAN À AIGUILLES (#23606) : l'heure n'y est pas écrite, elle y est
 * DESSINÉE. Le film sans donnée retire les aiguilles ; le client les repeint,
 * tournées autour du pivot jusqu'à l'heure de l'emplacement, puis le cache du
 * pivot par-dessus.
 */
export type CatalogueInstantClock = {
  readonly slot: string;
  /** L'heure que le dessin montre (« 18:42 ») : la valeur par défaut de l'emplacement. */
  readonly text: string;
  readonly cx: number;
  readonly cy: number;
  readonly hands: readonly CatalogueInstantHand[];
  /** Le cache du pivot, repeint par-dessus les aiguilles ; `null` sans cache. */
  readonly cap: { readonly r: number; readonly fill: string } | null;
};

/** Un segment d'un chiffre, dans le repère du dessin. `pd` est l'empreinte de son tracé s'il est dessiné, `null` s'il est éteint dans le dessin (le relevé l'a reconstitué). */
export type CatalogueInstantSegment = {
  readonly points: readonly (readonly [number, number])[];
  readonly pd: string | null;
};

/**
 * UN AFFICHEUR À SEGMENTS (#23630) : le dessin ne peint que les segments
 * allumés. Le relevé reconstitue les sept positions de chaque chiffre, dans
 * l'ordre a b c d e f g (haut, haut droit, bas droit, bas, bas gauche, haut
 * gauche, milieu). Le film sans donnée retire les segments dessinés ; le
 * client peint ceux de l'heure de l'emplacement.
 */
export type CatalogueInstantDisplay = {
  readonly slot: string;
  /** L'heure que le dessin montre (« 23:59 ») : la valeur par défaut de l'emplacement. */
  readonly text: string;
  readonly layers: readonly CatalogueInstantLayer[];
  /** Quatre chiffres (heures puis minutes), de sept segments chacun. */
  readonly digits: readonly (readonly CatalogueInstantSegment[])[];
};

export type CatalogueInstant = {
  /** L'empreinte du SVG relevé : un dessin changé depuis le relevé se relève. */
  readonly src: string;
  /** Les classes animées qui portent une donnée : figées dans le film, pour que le texte réécrit ne décroche pas de son support. */
  readonly freeze: readonly string[];
  readonly lines: readonly CatalogueInstantLine[];
  /** Le cadran, si le dessin montre l'heure par des aiguilles. Un ancien client l'ignore : sans ligne, le dessin n'est pas un Instant pour lui. */
  readonly clock?: CatalogueInstantClock;
  /** L'afficheur, si le dessin montre l'heure par des segments. Un ancien client l'ignore, comme le cadran. */
  readonly display?: CatalogueInstantDisplay;
};

/**
 * Un palier d'une échelle : le dessin, et la valeur qu'il montre. Un palier
 * sans nombre (« en charge ») se choisit par son texte.
 */
export type CatalogueInstantStep = {
  readonly id: string;
  readonly value: number | null;
  readonly text: string;
};

/**
 * UNE ÉCHELLE (#23608) : une famille de dessins qui montrent la même donnée à
 * des paliers différents — la pile se vide et rougit, le thermomètre monte et
 * passe du bleu au rouge. La valeur saisie choisit le dessin de son palier ;
 * le texte s'écrit ensuite par-dessus, dans le style de ce dessin.
 *
 * Tous les paliers écrivent la donnée dans le MÊME emplacement : la valeur
 * reçue sous `slot` vaut pour chacun.
 */
export type CatalogueInstantScale = {
  readonly datum: string;
  readonly slot: string;
  /** Dans l'ordre des valeurs, les paliers sans nombre à la fin. */
  readonly steps: readonly CatalogueInstantStep[];
};

export type CatalogueInstantIndex = {
  readonly v: number;
  /** Le côté du dessin : 240 pour tous les dessins du catalogue. */
  readonly box: number;
  readonly fonts: Readonly<Record<string, CatalogueInstantFont>>;
  readonly items: Readonly<Record<string, CatalogueInstant>>;
  /** Les échelles, par famille (`fait-main.batterie-pile`). Absent d'un index d'avant #23608. */
  readonly scales?: Readonly<Record<string, CatalogueInstantScale>>;
};

/** Les emplacements d'un dessin, dans l'ordre, chacun avec sa donnée et sa valeur par défaut ; le cadran en dernier. */
export function catalogueInstantSlots(instant: CatalogueInstant): readonly { readonly slot: string; readonly datum: string; readonly text: string }[] {
  const written = instant.lines.reduce<readonly { readonly slot: string; readonly datum: string; readonly text: string }[]>((slots, line) => {
    if (line.slot === null || slots.some((s) => s.slot === line.slot)) return slots;
    const parts = instant.lines.filter((l) => l.slot === line.slot);
    const text =
      line.form?.value ??
      (line.flow !== undefined ? parts.map((p) => p.text).join(' ') : line.part === null ? line.text : parts.map((p) => p.text).join(line.part.separator));
    return [...slots, { slot: line.slot, datum: line.datum, text }];
  }, []);
  const drawn = [instant.clock, instant.display].flatMap((shown) => (shown === undefined ? [] : [shown]));
  return drawn.reduce((slots, shown) => (slots.some((s) => s.slot === shown.slot) ? slots : [...slots, { slot: shown.slot, datum: 'heure', text: shown.text }]), written);
}

/**
 * L'heure qu'une valeur saisie écrit, en heures et minutes : « 19:53 »,
 * « 7h15 », « 19 h 53 », « 20 h », et sur 12 heures « 7:53 PM », « 7:53 p.m. »
 * (ce que pré-remplit une locale américaine, #23637). `null` pour ce qui
 * n'est pas une heure.
 */
export function catalogueInstantClockTime(value: string): { readonly hours: number; readonly minutes: number } | null {
  const found = /^\s*(\d{1,2})\s*(?:[:h.]\s*(\d{2})?)\s*(?:([ap])\.?\s*m\.?)?\s*$/iu.exec(value);
  if (found === null) return null;
  const written = Number(found[1]);
  const minutes = found[2] === undefined ? 0 : Number(found[2]);
  const meridiem = found[3]?.toLowerCase();
  if (minutes >= 60) return null;
  if (meridiem === undefined) return written < 24 ? { hours: written, minutes } : null;
  if (written < 1 || written > 12) return null;
  return { hours: (written % 12) + (meridiem === 'p' ? 12 : 0), minutes };
}

/** L'angle d'une aiguille à cette heure, en degrés dans le sens des aiguilles depuis midi. */
export function catalogueInstantHandAngle(unit: CatalogueInstantHand['unit'], time: { readonly hours: number; readonly minutes: number }): number {
  return unit === 'minute' ? time.minutes * 6 : ((time.hours % 12) + time.minutes / 60) * 30;
}

/**
 * **La rotation à donner à chaque aiguille** pour qu'elle montre l'heure de
 * l'emplacement (ou, pour un Instant parti en direct, l'heure qui court) :
 * l'angle visé moins celui où le dessin la pose. Sans heure lisible, les
 * aiguilles restent où le dessin les pose (rotation nulle).
 *
 * Miroir Swift : `StickerCatalogueInstantClock.rotations(for:)`.
 */
export function catalogueInstantClockRotations(clock: CatalogueInstantClock, value: string | undefined): readonly number[] {
  const time = value === undefined ? null : catalogueInstantClockTime(value);
  return clock.hands.map((hand) => (time === null ? 0 : catalogueInstantHandAngle(hand.unit, time) - hand.angle));
}

/** Les segments allumés de chaque chiffre, de 0 à 9 (miroir Swift : `StickerCatalogueInstantDisplay.digitSegments`). */
export const CATALOGUE_INSTANT_DIGIT_SEGMENTS = ['abcdef', 'bc', 'abdeg', 'abcdg', 'bcfg', 'acdfg', 'acdefg', 'abc', 'abcdefg', 'abcdfg'] as const;
const SEGMENT_ROLES = ['a', 'b', 'c', 'd', 'e', 'f', 'g'] as const;

/** Les quatre chiffres d'une heure, son zéro gardé : « 7h05 » s'écrit 0 7 0 5. */
export function catalogueInstantTimeDigits(time: { readonly hours: number; readonly minutes: number }): readonly number[] {
  return [Math.floor(time.hours / 10), time.hours % 10, Math.floor(time.minutes / 10), time.minutes % 10];
}

/**
 * **Les segments à allumer**, chiffre par chiffre, pour l'heure de
 * l'emplacement (ou l'heure qui court). Sans heure lisible, l'afficheur
 * montre l'heure du dessin.
 *
 * Miroir Swift : `StickerCatalogueInstantDisplay.lit(for:)`.
 */
export function catalogueInstantDisplayLit(display: CatalogueInstantDisplay, value: string | undefined): readonly (readonly boolean[])[] {
  const time = (value === undefined ? null : catalogueInstantClockTime(value)) ?? catalogueInstantClockTime(display.text);
  const digits = time === null ? [] : catalogueInstantTimeDigits(time);
  return display.digits.map((_, at) => {
    const digit = digits[at];
    const lit: string = digit === undefined ? '' : CATALOGUE_INSTANT_DIGIT_SEGMENTS[digit] ?? '';
    return SEGMENT_ROLES.map((role) => lit.includes(role));
  });
}

const clipped = (value: string, up: boolean): string => {
  const trimmed = up ? value.trim().toUpperCase() : value.trim();
  return [...trimmed].length <= STICKER_VIVANT_MAX_LENGTH ? trimmed : `${[...trimmed].slice(0, STICKER_VIVANT_MAX_LENGTH - 1).join('').trimEnd()}…`;
};

const scalars = (text: string): number => [...text].length;

/**
 * **Un texte coupé entre deux mots sur des lignes de ces largeurs** (#23609) :
 * la coupe retenue est celle dont la ligne la plus pleine, rapportée à sa
 * largeur, l'est le moins ; à égalité, la première trouvée. Un texte de moins
 * de mots que de lignes en met un par ligne, depuis la première.
 *
 * Miroir Swift : `StickerCatalogueInstantFlow.pieces(of:widths:)`.
 */
export function catalogueInstantFlow(value: string, widths: readonly number[]): readonly string[] {
  const words = value.trim().split(/\s+/u).filter((word) => word !== '');
  const count = widths.length;
  if (count === 0) return [];
  if (words.length <= count) return widths.map((_, i) => words[i] ?? '');
  const fill = (from: number, to: number, at: number): number => scalars(words.slice(from, to).join(' ')) / Math.max(widths[at] ?? 1, 1);
  const best = (from: number, at: number): { readonly worst: number; readonly breaks: readonly number[] } => {
    if (at === count - 1) return { worst: fill(from, words.length, at), breaks: [] };
    const ends = Array.from({ length: words.length - from - (count - at - 1) }, (_, k) => from + k + 1);
    return ends.reduce<{ readonly worst: number; readonly breaks: readonly number[] }>(
      (kept, end) => {
        const rest = best(end, at + 1);
        const worst = Math.max(fill(from, end, at), rest.worst);
        return worst < kept.worst ? { worst, breaks: [end, ...rest.breaks] } : kept;
      },
      { worst: Number.POSITIVE_INFINITY, breaks: [] },
    );
  };
  const cuts = [0, ...best(0, 0).breaks, words.length];
  return widths.map((_, i) => words.slice(cuts[i], cuts[i + 1]).join(' '));
}

const UNITS_FR = ['zéro', 'un', 'deux', 'trois', 'quatre', 'cinq', 'six', 'sept', 'huit', 'neuf', 'dix', 'onze', 'douze', 'treize', 'quatorze', 'quinze', 'seize', 'dix-sept', 'dix-huit', 'dix-neuf'];
const TENS_FR = ['', '', 'vingt', 'trente', 'quarante', 'cinquante'];

/** Un nombre de 0 à 59 en toutes lettres, au féminin (« une heure », « vingt et une »). */
const numberFr = (n: number): string => {
  const masculine = n < 20 ? (UNITS_FR[n] as string) : n % 10 === 0 ? (TENS_FR[n / 10] as string) : `${TENS_FR[Math.floor(n / 10)]}${n % 10 === 1 ? ' et un' : `-${UNITS_FR[n % 10]}`}`;
  return masculine.replace(/(^|[ -])un$/u, '$1une');
};
const capitalized = (word: string): string => (word === '' ? word : `${word[0]?.toUpperCase()}${word.slice(1)}`);

/**
 * **Les morceaux d'une heure**, tels qu'un gabarit de ligne les place : en
 * chiffres (`h`, `hh`, `mm`) et en toutes lettres, en français, la langue des
 * dessins qui l'écrivent ainsi. Les quarts et la demie se disent, l'heure
 * pile aussi ; « moins le quart » passe à l'heure suivante.
 *
 * Miroir Swift : `StickerCatalogueInstantForm.tokens(for:)`.
 */
export function catalogueInstantTimeTokens(time: { readonly hours: number; readonly minutes: number }): Readonly<Record<string, string>> {
  const spoken = time.minutes === 45 ? (time.hours + 1) % 24 : time.hours;
  const noon = spoken === 0 || spoken === 12;
  const heure = spoken === 0 ? 'minuit' : spoken === 12 ? 'midi' : numberFr(spoken);
  const heures = noon ? '' : spoken === 1 ? 'heure' : 'heures';
  const minutes =
    time.minutes === 0 ? 'pile' : time.minutes === 15 ? 'et quart' : time.minutes === 30 ? (noon ? 'et demi' : 'et demie') : time.minutes === 45 ? 'moins le quart' : numberFr(time.minutes);
  return {
    h: String(time.hours),
    hh: String(time.hours).padStart(2, '0'),
    mm: String(time.minutes).padStart(2, '0'),
    heure,
    Heure: capitalized(heure),
    heures,
    minutes,
    Minutes: capitalized(minutes),
  };
}

/** Ce qu'une ligne en forme écrit pour cette valeur ; `null` si la valeur n'est pas une heure. */
const formText = (form: CatalogueInstantForm, value: string): string | null => {
  const time = catalogueInstantClockTime(value);
  if (time === null) return null;
  const tokens = catalogueInstantTimeTokens(time);
  return form.template.replace(/\{(\w+)\}/gu, (whole, name: string) => tokens[name] ?? whole).replace(/\s+/gu, ' ').trim();
};

/** Ce qu'une ligne écrit : la valeur de son emplacement (ou sa partie, ou sa forme), sinon le texte du dessin. */
export function catalogueInstantLineText(line: CatalogueInstantLine, slots: Readonly<Record<string, string>>): string {
  if (line.slot === null) return line.text;
  const value = slots[line.slot];
  if (value === undefined || value.trim() === '') return line.text;
  if (line.flow !== undefined) return clipped(catalogueInstantFlow(value, line.flow.widths)[line.flow.index] ?? '', line.up);
  if (line.form !== undefined) {
    const shaped = formText(line.form, value);
    return shaped === null ? line.text : line.up ? shaped.toUpperCase() : shaped;
  }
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

/** Le nombre qu'une valeur saisie commence par écrire (« -5° », « −2 °C », « 87 % », « 12,5 km ») ; `null` sans nombre. */
export function catalogueInstantNumber(value: string): number | null {
  const found = /^\s*([-−]?)\s*(\d+(?:[.,]\d+)?)/u.exec(value);
  if (found === null) return null;
  const magnitude = Number((found[2] as string).replace(',', '.'));
  return found[1] === '' ? magnitude : -magnitude;
}

const folded = (text: string): string => text.normalize('NFC').toLocaleLowerCase('fr').replace(/\s+/gu, ' ').trim();

/**
 * **Le dessin qui montre cette valeur** (#23608) : dans l'échelle de `id`, le
 * palier dont la valeur est la plus proche de celle saisie (à égalité, le plus
 * bas), ou celui dont le texte est celui saisi (« en charge »). Sans échelle,
 * sans valeur, ou avec une valeur qu'aucun palier ne dit, le dessin choisi.
 *
 * C'est le LECTEUR qui l'applique, au rendu : le message porte le dessin choisi
 * et la valeur, et un ancien client montre l'image jointe, rendue de même.
 *
 * Miroir Swift : `StickerCatalogueInstantIndex.drawnTemplateId(_:slots:)`.
 */
export function catalogueInstantDrawn(index: Pick<CatalogueInstantIndex, 'scales'>, id: string, slots: Readonly<Record<string, string>>): string {
  const scale = Object.values(index.scales ?? {}).find((s) => s.steps.some((step) => step.id === id));
  const value = scale === undefined ? undefined : slots[scale.slot];
  if (scale === undefined || value === undefined || value.trim() === '') return id;
  const number = catalogueInstantNumber(value);
  if (number === null) return scale.steps.find((step) => folded(step.text) === folded(value))?.id ?? id;
  const nearest = scale.steps.reduce<CatalogueInstantStep | null>((best, step) => {
    if (step.value === null) return best;
    if (best === null || best.value === null) return step;
    return Math.abs(step.value - number) < Math.abs(best.value - number) ? step : best;
  }, null);
  return nearest?.id ?? id;
}
