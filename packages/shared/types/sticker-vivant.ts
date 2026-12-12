import type { StickerInstantField, StickerInstantTab } from './sticker-instant-tabs';

/**
 * LES STICKERS VIVANTS (#23432). Un sticker vivant EST un sticker Instant : il
 * écrit ses données dans son dessin, au plus `STICKER_INSTANT_MAX_DATA`. Ce qui
 * le rend vivant : UNE de ses données se met à jour par ÉVÉNEMENT, tant que le
 * sticker est à l'écran, au lieu de rester figée sur la valeur de l'envoi.
 *
 * Le premier, l'exemple, est l'HORLOGE : sa donnée vivante est l'heure, que
 * l'événement « une seconde passe » met à jour, au fuseau de l'expéditeur. Ses
 * deux autres données (le lieu, un mot) sont saisies et voyagent dans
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
  /** La donnée qu'un événement met à jour tant que le sticker est visible. */
  readonly live: StickerInstantField;
  /** Le repli d'un lecteur qui ne dessine pas ce sticker. */
  readonly emoji: string;
};

export const STICKER_VIVANTS: readonly StickerVivant[] = [
  { id: 'horloge', tab: 'heure', data: ['heure', 'lieu', 'texte'], live: 'heure', emoji: '🕰️' },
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
