import type { StickerInstantField, StickerInstantTab } from './sticker-instant-tabs';

/**
 * LES INSTANTS VIVANTS (#23432). Un Instant vivant est DESSINÉ par le client,
 * et la donnée fait partie du dessin : l'heure tient les aiguilles d'un cadran,
 * le lieu est écrit sur l'épingle, la batterie remplit la pile. Il remplace la
 * plaque que #23220 collait sous un dessin du catalogue figé sur sa propre
 * valeur (un cadran à 18:42 au-dessus d'une plaque « 10:30 »).
 *
 * Un Instant vivant porte au plus TROIS données. Une horloge en direct en
 * compte une, l'heure, qu'elle ne reçoit pas : elle la LIT, au fuseau de
 * l'expéditeur, tant qu'elle est à l'écran. Ses autres données (lieu, mots)
 * sont saisies et voyagent dans `MessageSticker.slots`, sous le nom de leur
 * donnée.
 *
 * Miroir Swift : `StickerVivant` (`packages/MeeshySDK/Sources/MeeshySDK/Stickers/StickerVivant.swift`),
 * gardé par `packages/shared/__tests__/sticker-vivant.test.ts`.
 */
export const STICKER_VIVANT_PREFIX = 'vivant.';

/** L'emplacement qui porte le fuseau IANA de l'expéditeur d'une horloge en direct. */
export const STICKER_VIVANT_TIME_ZONE_SLOT = 'fuseau';

/** Le plafond de données d'un Instant vivant, l'heure lue en direct comprise. */
export const STICKER_VIVANT_MAX_DATA = 3;

/** La plus longue valeur qu'un emplacement accepte ; au-delà, le dessin coupe. */
export const STICKER_VIVANT_MAX_LENGTH = 40;

export type StickerVivant = {
  readonly id: string;
  readonly tab: StickerInstantTab;
  /** Les données SAISIES, dans l'ordre du dessin : la première est la plus grande. */
  readonly data: readonly StickerInstantField[];
  /** Une horloge en direct : l'heure se lit, au fuseau de l'expéditeur, tant que le sticker est visible. */
  readonly live: boolean;
  /** Le repli d'un lecteur qui ne dessine pas cet Instant. */
  readonly emoji: string;
};

export const STICKER_VIVANTS: readonly StickerVivant[] = [
  { id: 'horloge', tab: 'heure', data: ['lieu', 'texte'], live: true, emoji: '🕰️' },
  { id: 'flip', tab: 'heure', data: ['lieu', 'texte'], live: true, emoji: '⏰' },
  { id: 'reveil', tab: 'heure', data: ['texte', 'lieu'], live: true, emoji: '⏰' },
  { id: 'neon', tab: 'heure', data: ['texte'], live: true, emoji: '🌃' },
  { id: 'calendrier', tab: 'date', data: ['date', 'heure', 'texte'], live: false, emoji: '📅' },
  { id: 'billet', tab: 'date', data: ['texte', 'date', 'heure'], live: false, emoji: '🎟️' },
  { id: 'epingle', tab: 'lieu', data: ['lieu', 'date', 'texte'], live: false, emoji: '📍' },
  { id: 'polaroid', tab: 'lieu', data: ['lieu', 'texte', 'date'], live: false, emoji: '📸' },
  { id: 'meteo', tab: 'meteo', data: ['meteo', 'temperature', 'lieu'], live: false, emoji: '🌤️' },
  { id: 'pile', tab: 'niveau', data: ['batterie', 'appareil', 'texte'], live: false, emoji: '🔋' },
  { id: 'route', tab: 'distance', data: ['distance', 'lieu', 'texte'], live: false, emoji: '🛣️' },
  { id: 'bulle', tab: 'texte', data: ['texte', 'heure', 'lieu'], live: false, emoji: '💬' },
];

const BY_ID: ReadonlyMap<string, StickerVivant> = new Map(STICKER_VIVANTS.map((vivant) => [vivant.id, vivant]));

export const stickerVivantTemplateId = (vivant: Pick<StickerVivant, 'id'>): string => `${STICKER_VIVANT_PREFIX}${vivant.id}`;

/** L'Instant vivant qu'un `templateId` reçu désigne ; `undefined` pour tout autre sticker. */
export function stickerVivantOf(templateId: string | null | undefined): StickerVivant | undefined {
  if (templateId === null || templateId === undefined || !templateId.startsWith(STICKER_VIVANT_PREFIX)) return undefined;
  return BY_ID.get(templateId.slice(STICKER_VIVANT_PREFIX.length));
}

const clipped = (value: string): string => {
  const trimmed = value.trim();
  return trimmed.length <= STICKER_VIVANT_MAX_LENGTH ? trimmed : `${trimmed.slice(0, STICKER_VIVANT_MAX_LENGTH - 1).trimEnd()}…`;
};

/**
 * Ce qui PART au fil : la valeur MONTRÉE de chaque donnée de l'Instant, coupée à
 * `STICKER_VIVANT_MAX_LENGTH`, et le fuseau de l'expéditeur pour une horloge en
 * direct. Une donnée vide ne part pas ; une donnée que l'Instant n'écrit pas non plus.
 */
export function stickerVivantSlots(
  vivant: StickerVivant,
  shown: Readonly<Partial<Record<string, string>>>,
  timeZone?: string,
): Readonly<Record<string, string>> {
  const data = vivant.data.flatMap((datum) => {
    const value = clipped(shown[datum] ?? '');
    return value === '' ? [] : [[datum, value] as const];
  });
  const zone = vivant.live && timeZone !== undefined && timeZone.trim() !== '' ? [[STICKER_VIVANT_TIME_ZONE_SLOT, timeZone.trim()] as const] : [];
  return Object.fromEntries([...data, ...zone]);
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
