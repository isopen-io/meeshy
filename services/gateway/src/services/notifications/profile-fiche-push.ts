import type { FastifyInstance } from 'fastify';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import type { GlobalUserRoleType } from '@meeshy/shared/types/role-types';
import {
  ROOMS,
  SERVER_EVENTS,
  type ProfileFicheChanges,
  type UserFicheUpdatedEventData,
} from '@meeshy/shared/types/socketio-events';

import type { ServerEmitIO } from '../../socketio/serverEmit';
import { selectForFields } from '../../utils/sparse-fieldset';
import { logWarn } from '../../utils/logger';
import { composePublicProfileFor, publicProfilePlan, type ProfileReader } from '../../routes/users/public-profile';

/**
 * **LA FICHE OUVERTE SUIT EN DIRECT CE QUE SON SUJET CHANGE** (#24912).
 *
 * `user:profile-changed` (#19384) dit seulement « relis la fiche » : une fiche ouverte devait
 * faire un aller-retour pour voir une bio, une voix ou une ville nouvelles. Cette poussée porte
 * la fiche ELLE-MÊME, sans rien relâcher de ce que la route décide : chaque lecteur reçoit la
 * fiche que `GET /directory/people/:handle` lui servirait, composée par `composePublicProfileFor`
 * (blocage, présence et fuseau, ville et adresses par son cercle, bio dans son Prisme). Aucune
 * charge n'est commune à deux lecteurs : la charge commune de `user:updated` a son propre type
 * (`UserUpdatedEventData`), fermé aux champs de fiche, et celle-ci le sien (`UserFicheUpdatedEventData`).
 * La bio n'est demandée au translator que dans les langues de chaque lecteur, comme la route, sous
 * le verrou par bio et par langue : un envoi coûte au plus une demande par langue de l'audience.
 *
 * L'audience est celle du signal (`profileChangedAudience`) : les liés de niveau Connaissance ou
 * plus et les partenaires de conversations directes, hors blocage — jamais chaque co-membre d'un
 * groupe, à qui un geste silencieux dirait que le sujet est actif.
 */
export const PROFILE_FICHE_FIELDS = [
  'bio',
  'bioLanguage',
  'bioTranslation',
  'languages',
  'profileDecor',
  'voicePublic',
  'voiceSampleUrl',
  'voiceSampleDurationMs',
  'voiceQuality',
  'city',
  'addresses',
  'lockedAddresses',
  'timezone',
] as const satisfies ReadonlyArray<keyof ProfileFicheChanges>;

const FICHE_FIELD_SET: ReadonlySet<string> = new Set(PROFILE_FICHE_FIELDS);

/** Les lecteurs composés en même temps : la poussée borne sa pression sur la base. */
const READERS_PER_WAVE = 8;

export type FicheReader = ProfileReader & { readonly id: string };

type ServedFiche = Readonly<Record<string, unknown>>;

/** La fiche servie à ce lecteur ; `null` = la route la lui refuserait (le sujet l'a bloqué). */
export type FicheComposer = (reader: FicheReader, subject: Record<string, unknown>) => Promise<ServedFiche | null>;

const stringOrNull = (value: unknown): string | null => (typeof value === 'string' ? value : null);
const numberOrNull = (value: unknown): number | null => (typeof value === 'number' ? value : null);
const listOf = <T>(value: unknown): readonly T[] => (Array.isArray(value) ? (value as T[]) : []);
const objectOrNull = <T>(value: unknown): T | null => (value !== null && typeof value === 'object' ? (value as T) : null);

/**
 * La fiche servie à un lecteur devient la part FICHE de `user:updated` : les treize champs, chacun
 * présent. Ce que la composition n'a pas servi à ce lecteur part à `null` (ou vide), jamais absent :
 * une clé absente se lit « inchangé », et le client garderait ce que le cercle vient de lui fermer.
 */
export function ficheChangesOf(served: ServedFiche): ProfileFicheChanges {
  return {
    bio: stringOrNull(served.bio),
    bioLanguage: stringOrNull(served.bioLanguage),
    bioTranslation: objectOrNull(served.bioTranslation),
    languages: listOf<string>(served.languages),
    profileDecor: objectOrNull(served.profileDecor),
    voicePublic: served.voicePublic === true,
    voiceSampleUrl: stringOrNull(served.voiceSampleUrl),
    voiceSampleDurationMs: numberOrNull(served.voiceSampleDurationMs),
    voiceQuality: numberOrNull(served.voiceQuality),
    city: stringOrNull(served.city),
    addresses: listOf(served.addresses),
    lockedAddresses: listOf(served.lockedAddresses),
    timezone: stringOrNull(served.timezone),
  };
}

async function readersWithRole(prisma: PrismaClient, readers: readonly string[]): Promise<ReadonlyMap<string, FicheReader>> {
  const rows = await prisma.user.findMany({ where: { id: { in: [...readers] } }, select: { id: true, role: true } });
  return new Map(rows.map((row) => {
    const id = String(row.id);
    return [id, { id, presence: { userId: id, role: row.role as GlobalUserRoleType } }] as const;
  }));
}

/** Ce qui sert à pousser : la ligne du sujet et le rôle de chaque lecteur. `null` = le sujet n'existe plus. */
type FichePreparation = { readonly subject: Record<string, unknown>; readonly roles: ReadonlyMap<string, FicheReader> } | null;

async function prepare(prisma: PrismaClient, params: { readonly userId: string; readonly readers: readonly string[] }): Promise<FichePreparation> {
  const subject = await prisma.user.findFirst({
    where: { id: params.userId },
    select: selectForFields(publicProfilePlan, FICHE_FIELD_SET),
  });
  if (!subject) return null;
  return { subject: subject as Record<string, unknown>, roles: await readersWithRole(prisma, params.readers) };
}

export type FicheDelivery = {
  readonly io: ServerEmitIO;
  readonly prisma: PrismaClient;
  readonly compose: FicheComposer;
  /** Le signal sans contenu de `user:profile-changed`, pour UN lecteur. */
  readonly signal: (readerId: string) => void;
  readonly onError?: (error: unknown) => void;
};

/**
 * Un lecteur reçoit sa fiche PUIS son signal. La composition qui refuse (`null` : le sujet l'a
 * bloqué) ne lui laisse RIEN, comme le 404 de la route ; celle qui échoue, ou un rôle introuvable,
 * lui laisse le seul signal — il relira sa fiche par la route.
 */
async function deliverTo(
  deps: FicheDelivery,
  params: { readonly userId: string; readonly subject: Record<string, unknown>; readonly reader: FicheReader | undefined; readonly readerId: string },
): Promise<void> {
  const served = params.reader ? await deps.compose(params.reader, params.subject).catch(() => undefined) : undefined;
  if (served === null) return;
  if (served !== undefined) {
    const payload: UserFicheUpdatedEventData = { userId: params.userId, changes: ficheChangesOf(served) };
    deps.io.to(ROOMS.user(params.readerId)).emit(SERVER_EVENTS.USER_UPDATED, payload);
  }
  deps.signal(params.readerId);
}

/**
 * La fiche de `userId`, composée pour chaque lecteur et poussée dans SA room, suivie aussitôt de
 * son signal : un lecteur n'attend jamais les vagues des autres pour l'un ni pour l'autre. Une
 * lecture du sujet qui échoue ne retire personne au signal — c'est ce qui partait avant la fiche.
 */
export async function emitProfileFicheToReaders(
  deps: FicheDelivery,
  params: { readonly userId: string; readonly readers: readonly string[] },
): Promise<void> {
  if (params.readers.length === 0) return;
  const prepared = await prepare(deps.prisma, params).catch((error: unknown) => {
    deps.onError?.(error);
    return null;
  });
  if (!prepared) {
    params.readers.forEach((readerId) => deps.signal(readerId));
    return;
  }
  for (let start = 0; start < params.readers.length; start += READERS_PER_WAVE) {
    const wave = params.readers.slice(start, start + READERS_PER_WAVE);
    await Promise.allSettled(
      wave.map((readerId) =>
        deliverTo(deps, { userId: params.userId, subject: prepared.subject, reader: prepared.roles.get(readerId), readerId }),
      ),
    );
  }
}

/** La composition de la route, pour un lecteur nommé : la seule que la production emploie. */
export function routeFicheComposer(fastify: FastifyInstance): FicheComposer {
  return async (reader, subject) => {
    try {
      return (await composePublicProfileFor(fastify, reader, subject as Parameters<typeof composePublicProfileFor>[2], FICHE_FIELD_SET)) as ServedFiche | null;
    } catch (error) {
      logWarn(fastify.log, `[PROFILE_FICHE] composition failed (reader=${reader.id})`, error);
      throw error;
    }
  };
}
