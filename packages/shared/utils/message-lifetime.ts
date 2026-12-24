/**
 * LA DURÉE DE VIE des messages d'une conversation (#26334, porteur 2026-12-24).
 *
 * Distincte de la FLAMME d'un message (`expiresAt`, `ephemeralDuration`) : la
 * flamme promet une destruction et sort le message de la recherche ; la durée
 * de vie est COMMUNE à tous, laisse le message ordinaire tant qu'il est servi,
 * et cesse de le servir à l'échéance SANS le détruire (conservation, #26336).
 *
 * - groupe : `envoi + durée`, reçu ou non ;
 * - directe : `réception par tous les autres + durée` ; jamais reçu, le message
 *   s'arrête 30 jours après l'envoi. Personne à attendre ⇒ départ à l'envoi.
 *
 * `Message` porte `lifetimeSeconds` (la durée gravée à l'envoi : changer le
 * réglage ne vaut que pour la suite), `lifetimeStartedAt` (nul tant qu'une
 * réception est attendue) et `lifetimeEndsAt` — la seule colonne que la lecture
 * interroge.
 */
import { messageLifetimeOpen } from '@meeshy/shared/utils/message-lifetime';

const HOUR_S = 60 * 60;
const DAY_S = 24 * HOUR_S;

/** Les durées admises, en secondes : 1 h, 24 h, 7 j, 30 j, 90 j. `null` = désactivé. */
export const MESSAGE_LIFETIME_SECONDS = [HOUR_S, DAY_S, 7 * DAY_S, 30 * DAY_S, 90 * DAY_S] as const;

export type MessageLifetimeSeconds = (typeof MESSAGE_LIFETIME_SECONDS)[number];

/** En directe, un message que personne ne reçoit s'arrête ce temps après son envoi. */
export const UNRECEIVED_DIRECT_LIFETIME_SECONDS = 30 * DAY_S;

export const isMessageLifetimeSeconds = (value: unknown): value is MessageLifetimeSeconds =>
  (MESSAGE_LIFETIME_SECONDS as readonly unknown[]).includes(value);

/** La conversation globale n'a pas de durée de vie. */
export const messageLifetimeAppliesTo = (conversationType: string | null | undefined): boolean =>
  conversationType !== 'global';

const plusSeconds = (from: Date, seconds: number): Date => new Date(from.getTime() + seconds * 1000);

/** Ce qui se grave sur le message à l'envoi. */
export type MessageLifetimeStamp = {
  readonly lifetimeSeconds: MessageLifetimeSeconds;
  /** Nul : le minuteur attend une réception, `lifetimeEndsAt` n'est qu'un plafond. */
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
      lifetimeEndsAt: plusSeconds(sentAt, UNRECEIVED_DIRECT_LIFETIME_SECONDS),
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

/**
 * Les champs qu'un client reçoit. Tant que le minuteur attend une réception,
 * l'échéance vaut `null` : le plafond de 30 jours est une règle du serveur, pas
 * un compte à rebours. Une ligne sans durée ne porte aucune clé.
 */
export function servedMessageLifetime<D extends Date | string = Date>(row: {
  readonly lifetimeSeconds?: number | null;
  readonly lifetimeStartedAt?: Date | string | null;
  readonly lifetimeEndsAt?: D | null;
}): ServedMessageLifetime<D> {
  if (row.lifetimeSeconds == null) return {};
  return { lifetimeSeconds: row.lifetimeSeconds, lifetimeEndsAt: row.lifetimeStartedAt == null ? null : row.lifetimeEndsAt ?? null };
}
