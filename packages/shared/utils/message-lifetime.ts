/**
 * LA DURÉE DE VIE des messages d'une conversation (#26334, porteur 2026-12-24).
 *
 * Distincte de la FLAMME d'un message (`expiresAt`, `ephemeralDuration`) : la
 * flamme promet une destruction et sort le message de la recherche ; la durée
 * de vie est COMMUNE à tous, laisse le message ordinaire tant qu'il est servi,
 * et cesse de le servir à l'échéance SANS le détruire (conservation, #26336).
 *
 * - groupe : `envoi + durée`, reçu ou non ;
 * - directe : `réception par tous les autres + durée`, le minuteur partant au
 *   plus tard 30 jours après l'envoi. Personne à attendre ⇒ départ à l'envoi.
 *
 * `Message` porte `lifetimeSeconds` (la durée gravée à l'envoi : changer le
 * réglage ne vaut que pour la suite), `lifetimeStartedAt` (nul tant qu'une
 * réception est attendue) et `lifetimeEndsAt` — la seule colonne que la lecture
 * interroge.
 */

const MINUTE_S = 60;
const HOUR_S = 60 * MINUTE_S;
const DAY_S = 24 * HOUR_S;
const MONTH_S = 30 * DAY_S;
const YEAR_S = 365 * DAY_S;

/**
 * Les durées proposées, dans l'ordre : 30 min, 1 h, 12 h, 24 h, 7 jours, 1, 3 et
 * 9 mois, 1 an. Une puce se dit par {@link messageLifetimeParts}, comme partout.
 */
export const MESSAGE_LIFETIME_PRESETS_SECONDS = [
  30 * MINUTE_S,
  HOUR_S,
  12 * HOUR_S,
  24 * HOUR_S,
  7 * DAY_S,
  MONTH_S,
  3 * MONTH_S,
  9 * MONTH_S,
  YEAR_S,
] as const;

/** Ce qu'un réglage accepte : un nombre entier de minutes, d'une minute à cinq ans. `null` = désactivé. */
export const MESSAGE_LIFETIME_BOUNDS_SECONDS = { min: MINUTE_S, max: 5 * YEAR_S, step: MINUTE_S } as const;

export const isMessageLifetimeSeconds = (value: unknown): value is number =>
  typeof value === 'number'
  && value % MESSAGE_LIFETIME_BOUNDS_SECONDS.step === 0
  && value >= MESSAGE_LIFETIME_BOUNDS_SECONDS.min
  && value <= MESSAGE_LIFETIME_BOUNDS_SECONDS.max;

export type MessageLifetimeUnit = 'year' | 'month' | 'day' | 'hour' | 'minute';
export type MessageLifetimePart = { readonly value: number; readonly unit: MessageLifetimeUnit };
export type MessageLifetimeParts = { readonly parts: readonly MessageLifetimePart[]; readonly approximate: boolean };

const MINUTES_BY_UNIT: ReadonlyArray<readonly [MessageLifetimeUnit, number]> = [
  ['year', YEAR_S / MINUTE_S],
  ['month', MONTH_S / MINUTE_S],
  ['day', DAY_S / MINUTE_S],
  ['hour', HOUR_S / MINUTE_S],
  ['minute', 1],
];

/**
 * Comment une durée se DIT : ses deux plus grandes unités non nulles, et
 * `approximate` quand il en reste. Vingt-quatre heures tout juste restent des
 * heures, comme on les choisit. Des nombres et des unités, jamais une phrase.
 * `null` hors d'un nombre entier de minutes. Aucun plafond : un client livré doit
 * pouvoir dire une durée qu'un serveur à venir admettrait (#9223).
 */
export function messageLifetimeParts(minutes: number): MessageLifetimeParts | null {
  if (!Number.isInteger(minutes) || minutes < 1) return null;
  if (minutes * MINUTE_S === DAY_S) return { parts: [{ value: DAY_S / HOUR_S, unit: 'hour' }], approximate: false };
  const { parts } = MINUTES_BY_UNIT.reduce<{ readonly left: number; readonly parts: readonly MessageLifetimePart[] }>(
    (spelled, [unit, size]) => (spelled.left < size
      ? spelled
      : { left: spelled.left % size, parts: [...spelled.parts, { value: Math.floor(spelled.left / size), unit }] }),
    { left: minutes, parts: [] },
  );
  return { parts: parts.slice(0, 2), approximate: parts.length > 2 };
}

/** En directe, le minuteur part au plus tard ce temps après l'envoi. */
export const LATEST_DIRECT_LIFETIME_START_SECONDS = MONTH_S;

/** La conversation globale n'a pas de durée de vie. */
export const messageLifetimeAppliesTo = (conversationType: string | null | undefined): boolean =>
  conversationType !== 'global';

const plusSeconds = (from: Date, seconds: number): Date => new Date(from.getTime() + seconds * 1000);

/** Ce qui se grave sur le message à l'envoi. */
export type MessageLifetimeStamp = {
  readonly lifetimeSeconds: number;
  /** Nul : le minuteur attend une réception, `lifetimeEndsAt` est le plus tard possible. */
  readonly lifetimeStartedAt: Date | null;
  readonly lifetimeEndsAt: Date;
};

export type MessageLifetimeAtSendInput = {
  readonly conversationType: string | null | undefined;
  readonly lifetimeSeconds: number | null | undefined;
  readonly sentAt: Date;
  /** Directe : reste-t-il un autre membre dont la réception est partagée ? */
  readonly awaitsReception: boolean;
};

/** Le minuteur attend-il une réception dans ce type de conversation ? */
export const lifetimeStartsAtReception = (conversationType: string | null | undefined): boolean =>
  conversationType === 'direct';

export function messageLifetimeAtSend(input: MessageLifetimeAtSendInput): MessageLifetimeStamp | null {
  const { conversationType, lifetimeSeconds, sentAt, awaitsReception } = input;
  if (!isMessageLifetimeSeconds(lifetimeSeconds) || !messageLifetimeAppliesTo(conversationType)) return null;
  if (lifetimeStartsAtReception(conversationType) && awaitsReception) {
    return {
      lifetimeSeconds,
      lifetimeStartedAt: null,
      lifetimeEndsAt: plusSeconds(sentAt, LATEST_DIRECT_LIFETIME_START_SECONDS + lifetimeSeconds),
    };
  }
  return { lifetimeSeconds, lifetimeStartedAt: sentAt, lifetimeEndsAt: plusSeconds(sentAt, lifetimeSeconds) };
}

/** L'échéance une fois que tous ceux qu'on attendait ont reçu. */
export const lifetimeEndsAfterReception = (input: { readonly lifetimeSeconds: number; readonly receivedAt: Date }): Date =>
  plusSeconds(input.receivedAt, input.lifetimeSeconds);

/**
 * La forme minimale que la loi interroge. La clé est facultative parce qu'une
 * ligne d'avant ce champ ne la porte pas ; toute lecture doit la `select`
 * ({@link MESSAGE_LIFETIME_SELECT}), un témoin de verdict ne voit pas son absence.
 */
export type MessageLifetimeRow = { readonly lifetimeEndsAt?: Date | string | null };

export const MESSAGE_LIFETIME_SELECT = { lifetimeEndsAt: true } as const;

/** Encore servi à l'instant `now` ? Une échéance illisible se tait. */
export function isWithinMessageLifetime(row: MessageLifetimeRow, now: Date): boolean {
  if (row.lifetimeEndsAt == null) return true;
  return new Date(row.lifetimeEndsAt).getTime() > now.getTime();
}

export type MessageLifetimeOpen = {
  OR: [
    { lifetimeEndsAt: { isSet: false } },
    { lifetimeEndsAt: null },
    { lifetimeEndsAt: { gt: Date } },
  ];
};

/**
 * La CLAUSE seule, pour un `where` écrit sur place : `AND: [messageLifetimeOpen()]`.
 * Toujours sous `AND` — étalée, son `OR` écraserait celui de l'appelant.
 */
export const messageLifetimeOpen = (now: Date = new Date()): MessageLifetimeOpen => ({
  OR: [{ lifetimeEndsAt: { isSet: false } }, { lifetimeEndsAt: null }, { lifetimeEndsAt: { gt: now } }],
});

/**
 * LE filtre de toute lecture de `Message` : `where` restreint à ce qui est
 * encore servi. Branches POSITIVES — sur MongoDB, Prisma écarte de toute
 * négation le document qui n'a pas la clé (#8309), donc tout l'historique
 * d'avant ce champ. Se compose par `AND`, sans jamais écraser celui de l'appelant.
 */
export function withinMessageLifetime<W extends object>(where: W, now: Date = new Date()): W & { AND: object[] } {
  const prior = (where as { readonly AND?: object | readonly object[] }).AND;
  const kept = prior === undefined ? [] : Array.isArray(prior) ? [...(prior as readonly object[])] : [prior];
  return { ...where, AND: [...kept, messageLifetimeOpen(now)] } as W & { AND: object[] };
}

/** Ce qu'une route ou un événement de message `select` pour servir la durée. */
export const SERVED_MESSAGE_LIFETIME_SELECT = {
  lifetimeSeconds: true,
  lifetimeStartedAt: true,
  lifetimeEndsAt: true,
} as const;

export type ServedMessageLifetime<D extends Date | string = Date> = {
  readonly lifetimeSeconds?: number;
  readonly lifetimeEndsAt?: D | null;
};

type LifetimeRow<D extends Date | string> = {
  readonly lifetimeSeconds?: number | null;
  readonly lifetimeStartedAt?: Date | string | null;
  readonly lifetimeEndsAt?: D | null;
};

/** Le minuteur court-il ? Armé par la réception, ou parti sans elle au plus tard. */
const isRunning = (row: LifetimeRow<Date | string>, lifetimeSeconds: number, now: Date): boolean =>
  row.lifetimeStartedAt != null
  || (row.lifetimeEndsAt != null && new Date(row.lifetimeEndsAt).getTime() - lifetimeSeconds * 1000 <= now.getTime());

/**
 * Les champs qu'un client reçoit. L'échéance vaut `null` tant que le minuteur
 * attend une réception : la date gravée n'est alors que le plus tard possible,
 * pas un compte à rebours. Une ligne sans durée ne porte aucune clé.
 */
export function servedMessageLifetime<D extends Date | string = Date>(row: LifetimeRow<D>, now: Date = new Date()): ServedMessageLifetime<D> {
  const { lifetimeSeconds, lifetimeEndsAt = null } = row;
  if (lifetimeSeconds == null) return {};
  return { lifetimeSeconds, lifetimeEndsAt: isRunning(row, lifetimeSeconds, now) ? lifetimeEndsAt : null };
}
