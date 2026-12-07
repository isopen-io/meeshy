/**
 * MON PROFIL SE SYNCHRONISE ENTRE MES APPAREILS (#18924) — l'émetteur de
 * `profile:updated`. Le contrat vit dans `@meeshy/shared/types/own-profile-sync`.
 *
 * Deux audiences, deux charges, jamais l'une par l'autre :
 *
 * | événement | audience | charge |
 * |---|---|---|
 * | `user:updated` | les PARTENAIRES (`emitUserUpdatedToPartners`) | le profil PUBLIC, filtré par `publicProfileChanges` |
 * | `profile:updated` | MES appareils (`user:<moi>`) | l'instantané PROPRE : langues, nom, photo, bannière, accent, bio, ville et son cercle (+ voix publique, adresses : #19399) |
 *
 * La charge propre se compose ICI, champ par champ, depuis la ligne écrite :
 * un appelant qui passerait la ligne `User` entière (`email`, `phoneNumber`,
 * `password`, `isOnline`…) ne fait rien partir de plus. Elle passe par le
 * schéma du contrat AVANT de partir : une ligne qui ne le satisfait pas (sans
 * instant d'écriture, par exemple) ne diffuse rien — on n'invente pas l'instant
 * sur lequel les clients arbitrent.
 */
import type { FastifyInstance } from 'fastify';
import { SERVER_EVENTS } from '@meeshy/shared/types/socketio-events';
import {
  OWN_PROFILE_FIELDS,
  profileUpdatedEventDataSchema,
  type OwnProfileField,
  type OwnProfileSnapshot,
  type ProfileUpdatedEventData,
} from '@meeshy/shared/types/own-profile-sync';

import { servedProfileAccentColor } from '@meeshy/shared/utils/profile-accent';

import { ownCity } from '../me/own-city';
import { loadOwnVoicePublic } from '../me/own-voice';

import { logError } from '../../utils/logger';
import { broadcastToUser } from '../../utils/socket-broadcast';

/**
 * Ce que la ligne écrite doit porter pour composer l'instantané. `profileAccentColor` y est
 * REQUIS (#19201) : une ligne lue sans lui ferait partir `null`, donc effacerait l'accent sur
 * mes autres appareils — le compilateur refuse un `select` qui l'oublie.
 */
export type OwnProfileRow = OwnProfileSnapshot & {
  readonly profileAccentColor: string | null;
  readonly bio: string;
  readonly city: string | null;
  readonly cityCircle: string | null;
  readonly id: string;
  readonly updatedAt: Date;
};

/**
 * Les colonnes de l'instantané, pour une lecture qui doit le COMPARER avant
 * d'écrire. `satisfies` tient la liste égale à `OWN_PROFILE_FIELDS` : un champ
 * ajouté au contrat ne compile plus tant que la lecture ne le demande pas.
 */
export const OWN_PROFILE_SELECT = {
  systemLanguage: true,
  regionalLanguage: true,
  customDestinationLanguage: true,
  displayName: true,
  firstName: true,
  lastName: true,
  username: true,
  avatar: true,
  banner: true,
  profileAccentColor: true,
  bio: true,
  city: true,
  cityCircle: true,
} as const satisfies Record<OwnProfileField, true>;

type OwnProfileColumns = { readonly [Field in OwnProfileField]?: string | null };

/**
 * L'écriture a-t-elle CHANGÉ l'instantané ? La ligne écrite comparée à la ligne
 * lue avant l'écriture, sur les champs de `OWN_PROFILE_FIELDS` — un champ absent vaut `null`, comme
 * dans la charge. Un champ PRÉSENT dans le corps n'en est pas un : l'iOS publié
 * renvoie prénom, nom et nom affiché inchangés à chaque enregistrement (#13825),
 * et une langue se réécrit à l'identique. Sans ligne lue avant, rien ne prouve un
 * changement : rien ne part.
 */
export function ownProfileSnapshotChanged(before: OwnProfileColumns | null | undefined, after: OwnProfileColumns): boolean {
  if (!before) return false;
  return OWN_PROFILE_FIELDS.some((field) => (before[field] ?? null) !== (after[field] ?? null));
}

/**
 * Ce que l'écriture doit réellement poser : le corps privé des champs de
 * l'instantané qui valent déjà la ligne lue (#19352). Une valeur renvoyée à
 * l'identique n'est pas une écriture : l'écrire écraserait ce qu'un AUTRE
 * appareil du compte a posé entre la lecture et l'écriture, sans qu'aucune
 * comparaison ultérieure ne le voie. Les champs hors instantané (taux de
 * complétion…) passent tels quels ; sans ligne lue, rien n'est retiré.
 */
export function omitUnchangedSnapshotFields<T extends Record<string, unknown>>(
  data: T,
  current: OwnProfileColumns | null | undefined,
): T {
  if (!current) return data;
  const unchanged = new Set<string>(
    OWN_PROFILE_FIELDS.filter((field) => field in data && (data[field] ?? null) === (current[field] ?? null)),
  );
  return Object.fromEntries(Object.entries(data).filter(([key]) => !unchanged.has(key))) as T;
}

/** L'instantané servi à mes appareils, ou `null` quand la ligne ne permet pas de le composer selon le contrat. */
export type OwnProfileExtras = {
  /** #19399 — ma voix publique, dérivée de `UserVoiceModel.voicePublicAt` : seule l'écriture qui la touche la sait. */
  readonly voicePublic?: boolean;
  /** #19399 — l'instant de l'écriture de mes adresses, que les appareils relisent par `GET /users/me/addresses`. */
  readonly addressesUpdatedAt?: string;
};

export function ownProfileUpdatedPayload(row: OwnProfileRow, extras: OwnProfileExtras = {}): ProfileUpdatedEventData | null {
  const parsed = profileUpdatedEventDataSchema.safeParse({
    userId: row.id,
    updatedAt: row.updatedAt instanceof Date ? row.updatedAt.toISOString() : row.updatedAt,
    profile: {
      systemLanguage: row.systemLanguage,
      regionalLanguage: row.regionalLanguage ?? null,
      customDestinationLanguage: row.customDestinationLanguage ?? null,
      displayName: row.displayName ?? null,
      firstName: row.firstName,
      lastName: row.lastName,
      username: row.username,
      avatar: row.avatar ?? null,
      banner: row.banner ?? null,
      profileAccentColor: servedProfileAccentColor(row.profileAccentColor),
      bio: row.bio ?? '',
      ...ownCity(row),
      ...(extras.voicePublic === undefined ? {} : { voicePublic: extras.voicePublic }),
    },
    ...(extras.addressesUpdatedAt === undefined ? {} : { addressesUpdatedAt: extras.addressesUpdatedAt }),
  });
  return parsed.success ? parsed.data : null;
}

/**
 * La diffusion vers mes autres appareils, après une écriture qui A EU LIEU.
 * Canal latéral : RIEN ici ne lève. Socket.IO absent ou émission en échec ⇒ un
 * avertissement de `broadcastToUser` ; une ligne hors contrat ⇒ une ligne
 * d'erreur, rien d'envoyé ; et toute autre levée est avalée, parce qu'une
 * écriture faite ne se rapporte JAMAIS comme un échec — le client rejouerait un
 * geste qui a déjà pris effet. L'appareil qui a écrit reçoit aussi l'écho :
 * c'est l'instantané qu'il tient déjà, que `ownProfileSnapshotIsStale` laisse
 * passer sans effet.
 */
export function announceOwnProfileUpdated(fastify: FastifyInstance, row: OwnProfileRow, extras: OwnProfileExtras = {}): boolean {
  try {
    const payload = ownProfileUpdatedPayload(row, extras);
    if (payload === null) {
      logError(fastify.log, `[PROFILE_SYNC] row does not satisfy the profile:updated contract, nothing sent (userId=${row.id})`);
      return false;
    }
    return broadcastToUser(fastify, row.id, SERVER_EVENTS.PROFILE_UPDATED, payload);
  } catch {
    return false;
  }
}

/**
 * Une écriture qui a pris effet alors que sa réponse s'est perdue (#19352) : `user.update` applique puis lève
 * (relecture perdue, réponse Mongo perdue). Le geste répond 500 et sa réservation est supprimée, si bien que sa
 * reprise lit une ligne qui porte déjà la valeur : `omitUnchangedSnapshotFields` vide l'écriture et la comparaison
 * ne voit plus rien. La ligne se relit donc au mieux, et l'instantané part s'il a changé. Canal latéral, comme
 * l'annonce : rien ici ne lève.
 */
export async function announceIfWrittenDespiteFailure(
  fastify: FastifyInstance,
  params: { readonly userId: string; readonly before: OwnProfileColumns | null | undefined },
): Promise<boolean> {
  if (!params.before) return false;
  try {
    const reread = await fastify.prisma.user.findUnique({
      where: { id: params.userId },
      select: { ...OWN_PROFILE_SELECT, id: true, updatedAt: true },
    });
    return reread !== null && ownProfileSnapshotChanged(params.before, reread) && announceOwnProfileUpdated(fastify, reread);
  } catch {
    return false;
  }
}

/**
 * #19399 — une écriture qui ne change aucune colonne de l'instantané mais change ce que mes appareils affichent :
 * ma voix publique (autre table) ou mes adresses (autre collection). L'instantané se RELIT (la ligne telle qu'elle
 * est, jamais composée du corps de la requête) et part avec la clé neuve ; il est absolu, donc idempotent. Canal
 * latéral, comme l'annonce : rien ici ne lève, et une ligne illisible ne diffuse rien.
 */
export async function announceOwnProfileExtras(
  fastify: FastifyInstance,
  params: { readonly userId: string; readonly addressesUpdatedAt?: string },
): Promise<boolean> {
  try {
    const { userId, ...extras } = params;
    const row = await fastify.prisma.user.findUnique({
      where: { id: userId },
      select: { ...OWN_PROFILE_SELECT, id: true, updatedAt: true },
    });
    return row !== null && announceOwnProfileUpdated(fastify, row, extras);
  } catch {
    return false;
  }
}

/**
 * #19399 — ma voix publique a changé : elle part telle que `GET /me` la sert (`deriveOwnVoiceFields` relu
 * en base), jamais la valeur du corps — une voix « publique » sans échantillon se sert « privée ». Un
 * modèle vocal illisible n'affirme rien : rien ne part.
 */
export async function announceOwnVoicePublic(fastify: FastifyInstance, userId: string): Promise<boolean> {
  try {
    const voicePublic = await loadOwnVoicePublic(fastify.prisma, userId);
    if (voicePublic === undefined) return false;
    const row = await fastify.prisma.user.findUnique({
      where: { id: userId },
      select: { ...OWN_PROFILE_SELECT, id: true, updatedAt: true },
    });
    return row !== null && announceOwnProfileUpdated(fastify, row, { voicePublic });
  } catch {
    return false;
  }
}
