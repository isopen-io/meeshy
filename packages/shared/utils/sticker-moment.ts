/**
 * LE STICKER DU MOMENT (#23125) — la loi PURE qui dit quels stickers le
 * moment appelle. Un sticker du catalogue déclare sous `q` le moment où il est
 * juste (`types/sticker-moment.ts`) ; cette loi lit le moment de l'APPAREIL —
 * l'instant, son fuseau, et la météo s'il la connaît — puis rend les stickers
 * dont la face est celle de maintenant, du plus rare au plus large.
 *
 * Tout se lit sur l'appareil : rien ne part au serveur. Le miroir Swift
 * (`StickerMoment`, MeeshySDK) rejoue les vecteurs ÉCRITS À LA MAIN de
 * `fixtures/sticker-moment/`.
 */
import {
  STICKER_MOMENT_DIMENSIONS,
  stickerMomentDimensionOf,
  type StickerMomentFace,
  type StickerMomentOfDay,
  type StickerSeason,
  type StickerWeather,
} from '../types/sticker-moment.js';

export type StickerHemisphere = 'nord' | 'sud';

/**
 * Ce que le moment lit, avec les valeurs des faces : `jour` 1 = lundi … 7 =
 * dimanche, `heure` l'heure pile la PLUS PROCHE (8 h 29 ⇒ 8, 8 h 30 ⇒ 9 : une
 * « heure pile » ne se propose qu'à moins d'une demi-heure d'elle), `moment`
 * par l'heure locale réelle, `saison` par l'hémisphère, `fete` « MM-JJ »,
 * `meteo` `null` quand l'appareil ne la connaît pas.
 */
export type StickerMomentReading = {
  readonly jour: number;
  readonly heure: number;
  readonly moment: StickerMomentOfDay;
  readonly mois: number;
  readonly saison: StickerSeason;
  readonly fete: string;
  readonly meteo: StickerWeather | null;
};

export type StickerMomentClock = {
  readonly at: Date;
  /** L'identifiant IANA du fuseau de l'appareil ; inconnu, il se lit en temps universel. */
  readonly timeZone: string;
  readonly weather?: StickerWeather | null;
};

const SOUTHERN_TIME_ZONE_PREFIXES = ['Australia/', 'Antarctica/', 'America/Argentina/'] as const;

/**
 * Les fuseaux de l'hémisphère sud hors des trois préfixes ci-dessus. Le fuseau
 * suit l'appareil quand il voyage, ce que la région de la langue ne fait pas :
 * c'est lui qui dit si décembre est l'été.
 */
export const STICKER_SOUTHERN_TIME_ZONES: readonly string[] = [
  'Pacific/Auckland',
  'Pacific/Chatham',
  'Pacific/Fiji',
  'Pacific/Noumea',
  'Pacific/Tahiti',
  'Pacific/Tongatapu',
  'Pacific/Apia',
  'Pacific/Efate',
  'Pacific/Norfolk',
  'Pacific/Rarotonga',
  'Pacific/Easter',
  'Pacific/Port_Moresby',
  'America/Buenos_Aires',
  'America/Santiago',
  'America/Punta_Arenas',
  'America/Montevideo',
  'America/Asuncion',
  'America/La_Paz',
  'America/Lima',
  'America/Sao_Paulo',
  'America/Bahia',
  'America/Maceio',
  'America/Recife',
  'America/Fortaleza',
  'America/Belem',
  'America/Araguaina',
  'America/Santarem',
  'America/Manaus',
  'America/Cuiaba',
  'America/Campo_Grande',
  'America/Porto_Velho',
  'America/Rio_Branco',
  'America/Eirunepe',
  'America/Noronha',
  'Atlantic/Stanley',
  'Atlantic/South_Georgia',
  'Atlantic/St_Helena',
  'Africa/Johannesburg',
  'Africa/Maputo',
  'Africa/Windhoek',
  'Africa/Gaborone',
  'Africa/Harare',
  'Africa/Lusaka',
  'Africa/Maseru',
  'Africa/Mbabane',
  'Africa/Blantyre',
  'Africa/Luanda',
  'Africa/Lubumbashi',
  'Africa/Dar_es_Salaam',
  'Africa/Kigali',
  'Africa/Bujumbura',
  'Indian/Antananarivo',
  'Indian/Mauritius',
  'Indian/Reunion',
  'Indian/Mayotte',
  'Indian/Comoro',
  'Indian/Kerguelen',
  'Asia/Jakarta',
  'Asia/Makassar',
  'Asia/Jayapura',
  'Asia/Dili',
];

export function stickerHemisphereOf(timeZone: string): StickerHemisphere {
  const southern =
    SOUTHERN_TIME_ZONE_PREFIXES.some((prefix) => timeZone.startsWith(prefix)) || STICKER_SOUTHERN_TIME_ZONES.includes(timeZone);
  return southern ? 'sud' : 'nord';
}

export function stickerMomentOfDay(hour: number): StickerMomentOfDay {
  if (hour < 5) return 'nuit';
  if (hour < 8) return 'aube';
  if (hour < 12) return 'matin';
  if (hour < 14) return 'midi';
  if (hour < 18) return 'apres-midi';
  if (hour < 22) return 'soir';
  return 'nuit';
}

const NORTHERN_SEASONS: readonly StickerSeason[] = ['hiver', 'hiver', 'printemps', 'printemps', 'printemps', 'ete', 'ete', 'ete', 'automne', 'automne', 'automne', 'hiver'];
const OPPOSITE_SEASON: Readonly<Record<StickerSeason, StickerSeason>> = {
  printemps: 'automne',
  ete: 'hiver',
  automne: 'printemps',
  hiver: 'ete',
};

/** Les saisons météorologiques : décembre à février est l'hiver au nord, l'été au sud. */
export function stickerSeasonOf(month: number, hemisphere: StickerHemisphere): StickerSeason {
  const northern = NORTHERN_SEASONS[month - 1] ?? 'hiver';
  return hemisphere === 'nord' ? northern : OPPOSITE_SEASON[northern];
}

type LocalClock = {
  readonly weekday: number;
  readonly month: number;
  readonly day: number;
  readonly hour: number;
  readonly minute: number;
};

const WEEKDAYS: Readonly<Record<string, number>> = { Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7 };

const formatterFor = (timeZone: string): Intl.DateTimeFormat => {
  const options: Intl.DateTimeFormatOptions = {
    weekday: 'short',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
    hourCycle: 'h23',
  };
  try {
    return new Intl.DateTimeFormat('en-US', { ...options, timeZone });
  } catch {
    return new Intl.DateTimeFormat('en-US', { ...options, timeZone: 'UTC' });
  }
};

function localClock(at: Date, timeZone: string): LocalClock {
  const parts = formatterFor(timeZone).formatToParts(at);
  const part = (type: Intl.DateTimeFormatPartTypes): string => parts.find((candidate) => candidate.type === type)?.value ?? '';
  return {
    weekday: WEEKDAYS[part('weekday')] ?? 1,
    month: Number(part('month')),
    day: Number(part('day')),
    hour: Number(part('hour')) % 24,
    minute: Number(part('minute')),
  };
}

const twoDigits = (value: number): string => String(value).padStart(2, '0');

export function readStickerMoment(clock: StickerMomentClock): StickerMomentReading {
  const local = localClock(clock.at, clock.timeZone);
  return {
    jour: local.weekday,
    heure: (local.hour + (local.minute >= 30 ? 1 : 0)) % 24,
    moment: stickerMomentOfDay(local.hour),
    mois: local.month,
    saison: stickerSeasonOf(local.month, stickerHemisphereOf(clock.timeZone)),
    fete: `${twoDigits(local.month)}-${twoDigits(local.day)}`,
    meteo: clock.weather ?? null,
  };
}

/** Le rang de la face dans la proposition, si elle est celle de maintenant ; `null` sinon. */
function rankNow(face: unknown, reading: StickerMomentReading): number | null {
  const dimension = stickerMomentDimensionOf(face);
  if (dimension === null || typeof face !== 'object' || face === null) return null;
  return Object.values(face)[0] === reading[dimension] ? STICKER_MOMENT_DIMENSIONS.indexOf(dimension) : null;
}

export const isStickerMomentNow = (face: StickerMomentFace, reading: StickerMomentReading): boolean => rankNow(face, reading) !== null;

/**
 * Les entrées dont la face est celle de maintenant : la fête, le jour, le
 * moment de la journée, l'heure pile, le mois, la saison, puis la météo connue
 * — l'ordre du catalogue départageant deux faces d'une même dimension. Une
 * entrée sans face, ou à face invalide, ne sort pas.
 */
export function stickerMomentNow<Entry extends { readonly q?: unknown }>(
  entries: readonly Entry[],
  reading: StickerMomentReading,
): readonly Entry[] {
  return entries
    .flatMap((entry, index) => {
      const rank = rankNow(entry.q, reading);
      return rank === null ? [] : [{ entry, index, rank }];
    })
    .sort((left, right) => left.rank - right.rank || left.index - right.index)
    .map(({ entry }) => entry);
}
