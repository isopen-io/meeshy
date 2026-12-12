import type { StickerInstantField, StickerInstantTab } from './sticker-instant-tabs';

/**
 * LES STICKERS VIVANTS (#23432). Techniquement, un sticker vivant EST un sticker
 * Instant : il écrit ses données dans son DESSIN, au plus
 * `STICKER_INSTANT_MAX_DATA`. Pour l'auteur, c'est une FAMILLE à côté des
 * Instants (sa propre puce, « Vivant ») : des dessins faits pour leur donnée —
 * l'heure tient les aiguilles, le lieu est écrit sur l'épingle, la batterie
 * remplit la pile —, là où un Instant de Mee pose sa donnée sur un film.
 *
 * Ce qui fait VIVRE certains d'entre eux : une donnée (`live`) mise à jour par
 * ÉVÉNEMENT tant que le sticker est à l'écran. Aujourd'hui, l'heure des quatre
 * horloges, que l'événement « le temps passe » met à jour, au fuseau de
 * l'expéditeur. Les autres données sont saisies et voyagent dans
 * `MessageSticker.slots`, sous le nom de leur donnée. La donnée vivante ne
 * voyage pas : le lecteur la LIT ; seul part ce qu'il faut pour la lire (le fuseau).
 *
 * Miroir Swift : `StickerVivant` (`packages/MeeshySDK/Sources/MeeshySDK/Stickers/StickerVivant.swift`),
 * gardé par `packages/shared/__tests__/sticker-vivant.test.ts`.
 */
export const STICKER_VIVANT_PREFIX = 'vivant.';

/** L'emplacement qui porte le fuseau IANA de l'expéditeur d'une heure vivante. */
export const STICKER_VIVANT_TIME_ZONE_SLOT = 'fuseau';

/** La plus longue valeur qu'un emplacement accepte ; au-delà, le dessin coupe. */
export const STICKER_VIVANT_MAX_LENGTH = 40;

export type StickerVivant = {
  readonly id: string;
  readonly tab: StickerInstantTab;
  /** TOUTES ses données, dans l'ordre du dessin, la vivante comprise : au plus `STICKER_INSTANT_MAX_DATA`. */
  readonly data: readonly StickerInstantField[];
  /** La donnée qu'un événement met à jour tant que le sticker est visible ; absente, le dessin est figé à l'envoi. */
  readonly live?: StickerInstantField;
  /** Le repli d'un lecteur qui ne dessine pas ce sticker. */
  readonly emoji: string;
};

export const STICKER_VIVANTS: readonly StickerVivant[] = [
  { id: 'horloge', tab: 'heure', data: ['heure', 'lieu', 'texte'], live: 'heure', emoji: '🕰️' },
  { id: 'flip', tab: 'heure', data: ['heure', 'lieu', 'texte'], live: 'heure', emoji: '⏰' },
  { id: 'reveil', tab: 'heure', data: ['heure', 'texte', 'lieu'], live: 'heure', emoji: '⏰' },
  { id: 'neon', tab: 'heure', data: ['heure', 'texte'], live: 'heure', emoji: '🌃' },
  { id: 'calendrier', tab: 'date', data: ['date', 'heure', 'texte'], emoji: '📅' },
  { id: 'billet', tab: 'date', data: ['texte', 'date', 'heure'], emoji: '🎟️' },
  { id: 'epingle', tab: 'lieu', data: ['lieu', 'date', 'texte'], emoji: '📍' },
  { id: 'polaroid', tab: 'lieu', data: ['lieu', 'texte', 'date'], emoji: '📸' },
  { id: 'meteo', tab: 'meteo', data: ['meteo', 'temperature', 'lieu'], emoji: '🌤️' },
  { id: 'pile', tab: 'niveau', data: ['batterie', 'appareil', 'texte'], emoji: '🔋' },
  { id: 'route', tab: 'distance', data: ['distance', 'lieu', 'texte'], emoji: '🛣️' },
  { id: 'bulle', tab: 'texte', data: ['texte', 'heure', 'lieu'], emoji: '💬' },
];

const BY_ID: ReadonlyMap<string, StickerVivant> = new Map(STICKER_VIVANTS.map((vivant) => [vivant.id, vivant]));

export const stickerVivantTemplateId = (vivant: Pick<StickerVivant, 'id'>): string => `${STICKER_VIVANT_PREFIX}${vivant.id}`;

/** Le sticker vivant qu'un `templateId` reçu désigne ; `undefined` pour tout autre sticker. */
export function stickerVivantOf(templateId: string | null | undefined): StickerVivant | undefined {
  if (templateId === null || templateId === undefined || !templateId.startsWith(STICKER_VIVANT_PREFIX)) return undefined;
  return BY_ID.get(templateId.slice(STICKER_VIVANT_PREFIX.length));
}

/** Les données que l'auteur SAISIT : toutes, sauf la vivante, qu'aucune saisie ne fige. */
export const stickerVivantWritten = (vivant: StickerVivant): readonly StickerInstantField[] =>
  vivant.data.filter((datum) => datum !== vivant.live);

const clipped = (value: string): string => {
  const trimmed = value.trim();
  return trimmed.length <= STICKER_VIVANT_MAX_LENGTH ? trimmed : `${trimmed.slice(0, STICKER_VIVANT_MAX_LENGTH - 1).trimEnd()}…`;
};

/**
 * Ce qui PART au fil : la valeur MONTRÉE de chaque donnée saisie, coupée à
 * `STICKER_VIVANT_MAX_LENGTH`, et, pour une heure vivante, le fuseau de
 * l'expéditeur. Une donnée vide ne part pas ; la donnée vivante non plus.
 */
export function stickerVivantSlots(
  vivant: StickerVivant,
  shown: Readonly<Partial<Record<string, string>>>,
  timeZone?: string,
): Readonly<Record<string, string>> {
  const data = stickerVivantWritten(vivant).flatMap((datum) => {
    const value = clipped(shown[datum] ?? '');
    return value === '' ? [] : [[datum, value] as const];
  });
  const zone = vivant.live === 'heure' && timeZone !== undefined && timeZone.trim() !== ''
    ? [[STICKER_VIVANT_TIME_ZONE_SLOT, timeZone.trim()] as const]
    : [];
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
 * L'heure qu'une horloge vivante montre à l'instant `at` : celle du fuseau de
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
