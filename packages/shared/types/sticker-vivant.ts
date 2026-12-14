import type { StickerInstantField, StickerInstantTab } from './sticker-instant-tabs';

/**
 * LES DESSINS D'INSTANTS, ET LE DIRECT (#23432).
 *
 * Un dessin d'Instant écrit ses données dans son DESSIN, au plus
 * `STICKER_INSTANT_MAX_DATA` : l'heure tient les aiguilles, le lieu est écrit
 * sur l'épingle, la batterie remplit la pile — là où un Instant de Mee pose sa
 * donnée sur un film.
 *
 * LE DIRECT EST UN CHOIX DE L'EXPÉDITEUR, À L'ENVOI, POUR TOUT INSTANT. Un
 * Instant qui porte une donnée qu'un ÉVÉNEMENT peut mettre à jour
 * (`STICKER_LIVE_DATA` : les données de l'HORLOGE — l'heure, la date, la
 * saison, le moment de la journée (#23811) —, que l'événement « le temps
 * passe » fait avancer, #23810) part soit FIGÉ — la valeur saisie —, soit EN DIRECT : il ajoute alors `vivant` (le nom
 * de la donnée qui vit) et `fuseau` (celui de l'expéditeur) à ses
 * emplacements, et le lecteur RAFRAÎCHIT, tant que le sticker est à l'écran,
 * TOUTES les données de l'horloge que l'Instant porte (`stickerLiveRefreshed`),
 * lues au fuseau de l'expéditeur. La valeur saisie part dans les deux cas :
 * c'est ce que montre un lecteur qui ne sait pas encore faire vivre.
 *
 * Le marqueur nomme UNE donnée, élue par la PRIORITÉ de `STICKER_LIVE_DATA` et
 * non par l'ordre du dessin : un calendrier en direct porte `vivant=heure`, et
 * un lecteur d'avant #23810, qui ne connaît que l'heure, la fait toujours
 * vivre. Un marqueur `date`, `saison` ou `moment` lui est inconnu : il montre la valeur
 * saisie (`stickerLiveOf` rend `null`), sans rien casser.
 *
 * Chaque famille range la donnée sous son propre nom d'emplacement — `heure`
 * pour un dessin, `time` pour un Instant de Mee — ; le marqueur, lui, nomme
 * toujours la DONNÉE (`heure`), le même pour toutes.
 *
 * Miroir Swift : `StickerVivant` et `StickerLive`
 * (`packages/MeeshySDK/Sources/MeeshySDK/Stickers/StickerVivant.swift`),
 * gardé par `packages/shared/__tests__/sticker-vivant.test.ts`.
 */
export const STICKER_VIVANT_PREFIX = 'vivant.';

/** L'emplacement qui dit qu'un Instant est parti EN DIRECT, et quelle donnée vit. */
export const STICKER_LIVE_SLOT = 'vivant';

/** Les données de l'HORLOGE : le lecteur les lit au fuseau de l'expéditeur, sans serveur. */
export const STICKER_LIVE_CLOCK_DATA: readonly StickerInstantField[] = ['heure', 'date', 'saison', 'moment'];

/**
 * Les données SUIVIES (#23813, #23815) : la distance et la batterie de
 * l'expéditeur, que le lecteur lit dans le partage de position en direct de la
 * conversation, tant qu'il dure. Sans partage, la valeur saisie reste. Seule la
 * donnée MARQUÉE suit ; le lieu ne suit jamais : c'est ce que l'expéditeur a
 * ÉCRIT (la destination d'une route), pas l'endroit où il se trouve.
 */
export const STICKER_LIVE_FOLLOWED_DATA: readonly StickerInstantField[] = ['distance', 'batterie'];

/**
 * Les données qui PORTENT le marqueur, dans l'ordre où elles le portent :
 * l'horloge d'abord, pour qu'un lecteur d'avant #23813 fasse vivre ce qu'il
 * sait, puis la distance et la batterie. Une météo ne part pas en direct pour
 * son seul lieu (#23814).
 */
export const STICKER_LIVE_DATA: readonly StickerInstantField[] = [...STICKER_LIVE_CLOCK_DATA, 'distance', 'batterie'];

/**
 * L'emplacement qui porte la DESTINATION d'une route en direct, posée à
 * l'envoi : « lat,lon » en degrés à quatre décimales. La distance se
 * recalcule jusqu'à elle ; un lecteur qui ne la connaît pas l'ignore.
 */
export const STICKER_LIVE_TARGET_SLOT = 'cible';

/** L'emplacement qui porte le fuseau IANA de l'expéditeur d'un Instant en direct. */
export const STICKER_VIVANT_TIME_ZONE_SLOT = 'fuseau';

/** La plus longue valeur qu'un emplacement accepte ; au-delà, le dessin coupe. */
export const STICKER_VIVANT_MAX_LENGTH = 40;

export type StickerVivant = {
  readonly id: string;
  readonly tab: StickerInstantTab;
  /** Ses données, dans l'ordre du dessin : au plus `STICKER_INSTANT_MAX_DATA`. */
  readonly data: readonly StickerInstantField[];
  /** Le repli d'un lecteur qui ne dessine pas ce sticker. */
  readonly emoji: string;
};

export const STICKER_VIVANTS: readonly StickerVivant[] = [
  { id: 'horloge', tab: 'heure', data: ['heure', 'lieu', 'texte'], emoji: '🕰️' },
  { id: 'flip', tab: 'heure', data: ['heure', 'lieu', 'texte'], emoji: '⏰' },
  { id: 'reveil', tab: 'heure', data: ['heure', 'texte', 'lieu'], emoji: '⏰' },
  { id: 'neon', tab: 'heure', data: ['heure', 'texte'], emoji: '🌃' },
  { id: 'ciel', tab: 'heure', data: ['moment', 'heure', 'lieu'], emoji: '🌅' },
  { id: 'calendrier', tab: 'date', data: ['date', 'heure', 'texte'], emoji: '📅' },
  { id: 'billet', tab: 'date', data: ['texte', 'date', 'heure'], emoji: '🎟️' },
  { id: 'epingle', tab: 'lieu', data: ['lieu', 'date', 'texte'], emoji: '📍' },
  { id: 'polaroid', tab: 'lieu', data: ['lieu', 'texte', 'date'], emoji: '📸' },
  { id: 'meteo', tab: 'meteo', data: ['meteo', 'temperature', 'lieu'], emoji: '🌤️' },
  { id: 'pile', tab: 'niveau', data: ['batterie', 'appareil', 'texte'], emoji: '🔋' },
  { id: 'route', tab: 'distance', data: ['distance', 'lieu', 'texte'], emoji: '🛣️' },
  { id: 'tension', tab: 'niveau', data: ['tension', 'texte'], emoji: '🩺' },
  { id: 'bulle', tab: 'texte', data: ['texte', 'heure', 'lieu'], emoji: '💬' },
];

const BY_ID: ReadonlyMap<string, StickerVivant> = new Map(STICKER_VIVANTS.map((vivant) => [vivant.id, vivant]));

export const stickerVivantTemplateId = (vivant: Pick<StickerVivant, 'id'>): string => `${STICKER_VIVANT_PREFIX}${vivant.id}`;

/** Le dessin qu'un `templateId` reçu désigne ; `undefined` pour tout autre sticker. */
export function stickerVivantOf(templateId: string | null | undefined): StickerVivant | undefined {
  if (templateId === null || templateId === undefined || !templateId.startsWith(STICKER_VIVANT_PREFIX)) return undefined;
  return BY_ID.get(templateId.slice(STICKER_VIVANT_PREFIX.length));
}

/** La donnée de ce dessin qui porte le marqueur du direct ; `undefined` : il part toujours figé. */
export const stickerVivantLivable = (vivant: StickerVivant): StickerInstantField | undefined =>
  STICKER_LIVE_DATA.find((datum) => vivant.data.includes(datum));

/** Les données qu'un lecteur réécrit dans un Instant parti en direct : toutes celles de l'horloge qu'il porte. */
export const stickerLiveRefreshed = (data: readonly StickerInstantField[]): readonly StickerInstantField[] =>
  data.filter((datum) => STICKER_LIVE_CLOCK_DATA.includes(datum));

/** Les données qu'un lecteur lit dans le partage en direct de l'expéditeur : toutes celles qu'il suit et que l'Instant porte. */
export const stickerLiveFollowing = (data: readonly StickerInstantField[]): readonly StickerInstantField[] =>
  data.filter((datum) => STICKER_LIVE_FOLLOWED_DATA.includes(datum));

export type StickerLiveTarget = { readonly latitude: number; readonly longitude: number };

const onEarth = (latitude: number, longitude: number): boolean =>
  Number.isFinite(latitude) && Number.isFinite(longitude) && Math.abs(latitude) <= 90 && Math.abs(longitude) <= 180;

/** Ce qu'une route en direct ajoute à ses emplacements pour viser sa destination ; rien hors des bornes de la Terre. */
export function stickerLiveTargetSlots(target: StickerLiveTarget): Readonly<Record<string, string>> {
  if (!onEarth(target.latitude, target.longitude)) return {};
  return { [STICKER_LIVE_TARGET_SLOT]: `${target.latitude.toFixed(4)},${target.longitude.toFixed(4)}` };
}

/** La destination qu'un sticker reçu porte ; `null` si elle manque ou est mal formée. */
export function stickerLiveTargetOf(slots: Readonly<Partial<Record<string, string>>> | undefined): StickerLiveTarget | null {
  const [first, second, ...rest] = (slots?.[STICKER_LIVE_TARGET_SLOT] ?? '').split(',').map((part) => part.trim());
  if (first === undefined || second === undefined || first === '' || second === '' || rest.length > 0) return null;
  const latitude = Number(first);
  const longitude = Number(second);
  return onEarth(latitude, longitude) ? { latitude, longitude } : null;
}

export type StickerLive = {
  /** La donnée que le lecteur rafraîchit. */
  readonly datum: StickerInstantField;
  /** Le fuseau de l'expéditeur ; absent, le lecteur lit le sien. */
  readonly timeZone?: string;
};

/**
 * Ce qu'un Instant envoyé EN DIRECT ajoute à ses emplacements : le marqueur et
 * le fuseau de l'expéditeur. Rien pour une donnée qui ne vit pas.
 */
export function stickerLiveSlots(datum: StickerInstantField, timeZone?: string): Readonly<Record<string, string>> {
  if (!STICKER_LIVE_DATA.includes(datum)) return {};
  if (!STICKER_LIVE_CLOCK_DATA.includes(datum)) return { [STICKER_LIVE_SLOT]: datum };
  const zone = timeZone?.trim() ?? '';
  return zone !== ''
    ? { [STICKER_LIVE_SLOT]: datum, [STICKER_VIVANT_TIME_ZONE_SLOT]: zone }
    : { [STICKER_LIVE_SLOT]: datum };
}

/** Le direct qu'un sticker reçu porte ; `null` : il est figé, ou sa donnée vivante est inconnue de ce lecteur. */
export function stickerLiveOf(slots: Readonly<Partial<Record<string, string>>> | undefined): StickerLive | null {
  const datum = STICKER_LIVE_DATA.find((candidate) => candidate === slots?.[STICKER_LIVE_SLOT]?.trim());
  if (datum === undefined) return null;
  const zone = slots?.[STICKER_VIVANT_TIME_ZONE_SLOT]?.trim() ?? '';
  return zone === '' ? { datum } : { datum, timeZone: zone };
}

const clipped = (value: string): string => {
  const trimmed = value.trim();
  return trimmed.length <= STICKER_VIVANT_MAX_LENGTH ? trimmed : `${trimmed.slice(0, STICKER_VIVANT_MAX_LENGTH - 1).trimEnd()}…`;
};

/**
 * Ce qui PART au fil : la valeur MONTRÉE de chaque donnée, coupée à
 * `STICKER_VIVANT_MAX_LENGTH` — l'heure comprise, que garde un lecteur qui ne
 * fait pas vivre —, et, si l'expéditeur l'envoie EN DIRECT et que le dessin a
 * une donnée qui vit, le marqueur et le fuseau. Une donnée vide ne part pas.
 */
export function stickerVivantSlots(
  vivant: StickerVivant,
  shown: Readonly<Partial<Record<string, string>>>,
  live?: { readonly timeZone?: string },
): Readonly<Record<string, string>> {
  const data = vivant.data.flatMap((datum) => {
    const value = clipped(shown[datum] ?? '');
    return value === '' ? [] : [[datum, value] as const];
  });
  const livable = stickerVivantLivable(vivant);
  const direct = live !== undefined && livable !== undefined ? stickerLiveSlots(livable, live.timeZone) : {};
  return { ...Object.fromEntries(data), ...direct };
}

export type StickerVivantClockReading = { readonly hour: number; readonly minute: number; readonly second: number };

const isTimeZone = (zone: string): boolean => {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: zone });
    return true;
  } catch {
    return false;
  }
};

/**
 * L'heure qu'une horloge en direct montre à l'instant `at` : celle du fuseau de
 * l'expéditeur quand il est connu et valide, celle du lecteur sinon.
 */
export function stickerVivantClock(at: Date, timeZone?: string): StickerVivantClockReading {
  const zone = timeZone !== undefined && isTimeZone(timeZone) ? timeZone : undefined;
  const parts = new Intl.DateTimeFormat('en-US', {
    hour: 'numeric', minute: 'numeric', second: 'numeric', hourCycle: 'h23', ...(zone !== undefined ? { timeZone: zone } : {}),
  }).formatToParts(at);
  const part = (type: Intl.DateTimeFormatPartTypes): number => Number(parts.find((p) => p.type === type)?.value ?? '0');
  return { hour: part('hour') % 24, minute: part('minute'), second: part('second') };
}

/** Les angles des aiguilles, en degrés depuis midi : l'heure avance avec les minutes, les minutes avec les secondes. */
export function stickerVivantHands(reading: StickerVivantClockReading): { readonly hour: number; readonly minute: number; readonly second: number } {
  const minute = reading.minute + reading.second / 60;
  return {
    hour: ((reading.hour % 12) + minute / 60) * 30,
    minute: minute * 6,
    second: reading.second * 6,
  };
}
