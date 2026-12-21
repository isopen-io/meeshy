import type { FastifyInstance } from 'fastify';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { relationLevelIfAtLeast } from '@meeshy/shared/types/relation';
import { ROOMS, SERVER_EVENTS, type UserProfileChangedEventData } from '@meeshy/shared/types/socketio-events';

import type { ServerEmitIO } from '../../socketio/serverEmit';
import { getBlockRelatedUserIds } from '../../utils/blocking';
import { getDirectConversationPartnerUserIds } from '../../utils/conversation-partners';
import { logWarn } from '../../utils/logger';
import { resolveSocketIO } from '../../utils/socket-broadcast';
import { comptesLies } from '../friendship';
import { emitProfileFicheToReaders, routeFicheComposer } from './profile-fiche-push';

/**
 * **UNE FICHE OUVERTE SE REVALIDE QUAND SON SUJET LA CHANGE** (#19384, chantier #18857).
 *
 * `user:profile-changed` ne transporte RIEN de la fiche : la ville, les adresses et le
 * décor sont découpés par le cercle de chaque lecteur, aucune charge commune ne peut
 * donc les porter sans en donner trop à quelqu'un. Le lecteur reçoit le sujet et
 * l'horloge, puis relit SA fiche (`GET /directory/people/:handle`, `If-None-Match`).
 *
 * L'audience est celle qui peut tenir la fiche en cache et y voir quelque chose de
 * plus que l'inconnu : les comptes liés au niveau Connaissance ou plus (la loi des
 * niveaux, `comptesLies`), et les partenaires de conversations DIRECTES. Jamais
 * chaque co-membre d'un groupe, d'un salon ou de « meeshy » : le signal part à
 * chaque geste SILENCIEUX (album réordonné, décor, voix), et le servir à des
 * centaines de comptes sans lien dirait à chacun que le sujet est actif à cette
 * seconde — ce que seule l'activité de conversation révèle (directive de présence
 * du 2026-08-25). Pour la même raison la charge ne porte aucune horloge : le
 * lecteur revalide par `If-None-Match`. Tout blocage, dans un sens ou dans
 * l'autre, retire le lecteur ; le sujet n'est jamais son propre lecteur
 * (`profile:updated` sert ses autres appareils). Chaque lecteur de la même audience
 * reçoit d'abord SA fiche dans `user:updated`, composée pour lui, puis son signal (#24912).
 */
const MIN_READER_LEVEL = 'ACQUAINTANCE' as const;

/**
 * Les champs de `PATCH /users/me` qui changent ce que sert la fiche d'un autre :
 * bio, ville et son cercle, les trois langues déclarées, la voix publique. Le nom,
 * la photo et la bannière ont déjà `user:updated` et sa charge publique commune.
 */
export const PROFILE_FICHE_BODY_FIELDS = [
  'bio',
  'city',
  'cityCircle',
  'systemLanguage',
  'regionalLanguage',
  'customDestinationLanguage',
  'voicePublic',
] as const;

type ProfileFicheBody = Readonly<Partial<Record<string, unknown>>>;

export const touchesProfileFiche = (body: ProfileFicheBody): boolean =>
  PROFILE_FICHE_BODY_FIELDS.some((field) => body[field] !== undefined);

export async function profileChangedAudience(prisma: PrismaClient, userId: string): Promise<string[]> {
  const [liens, partenaires, bloques] = await Promise.all([
    comptesLies(prisma, userId),
    getDirectConversationPartnerUserIds(prisma, userId),
    getBlockRelatedUserIds(prisma, userId),
  ]);
  const lecteursLies = liens.filter((lien) => relationLevelIfAtLeast(lien.niveau, MIN_READER_LEVEL) !== null).map((lien) => lien.id);
  return [...new Set([...lecteursLies, ...partenaires])].filter((id) => id && id !== userId && !bloques.has(id));
}

/** Le signal d'UN lecteur : sa room personnelle, le seul sujet. */
export function signalProfileChanged(io: ServerEmitIO, params: { readonly userId: string; readonly readerId: string }): void {
  const payload: UserProfileChangedEventData = { userId: params.userId };
  io.to(ROOMS.user(params.readerId)).emit(SERVER_EVENTS.USER_PROFILE_CHANGED, payload);
}

export async function emitProfileChanged(
  deps: { readonly io: ServerEmitIO; readonly prisma: PrismaClient },
  params: { readonly userId: string; readonly readers?: readonly string[] },
): Promise<void> {
  const readers = params.readers ?? (await profileChangedAudience(deps.prisma, params.userId));
  readers.forEach((readerId) => signalProfileChanged(deps.io, { userId: params.userId, readerId }));
}

/**
 * La poussée de la fiche (#24912) : chaque lecteur reçoit SA fiche, puis son signal, sans attendre
 * les autres. Une poussée qui lève en route laisse à ceux qu'elle n'a pas encore servis leur signal,
 * une fois — jamais deux.
 */
async function pushFicheThenSignal(
  fastify: FastifyInstance,
  io: ServerEmitIO,
  params: { readonly userId: string; readers: readonly string[] },
): Promise<void> {
  const signaled = new Set<string>();
  const signal = (readerId: string) => {
    if (signaled.has(readerId)) return;
    signaled.add(readerId);
    signalProfileChanged(io, { userId: params.userId, readerId });
  };
  const logFailure = (error: unknown) => logWarn(fastify.log, `[PROFILE_CHANGED] fiche push failed (userId=${params.userId})`, error);
  await emitProfileFicheToReaders(
    { io, prisma: fastify.prisma, compose: routeFicheComposer(fastify), signal, onError: logFailure },
    params,
  ).catch((error: unknown) => {
    logFailure(error);
    params.readers.forEach(signal);
  });
}

/**
 * Le geste des routes : un canal LATÉRAL. Sans Socket.IO, rien ; une lecture
 * d'audience qui échoue se journalise et l'écriture REST reste servie.
 *
 * `pushFiche` (vrai par défaut) : chaque lecteur reçoit D'ABORD sa fiche dans `user:updated`
 * (#24912), composée pour lui (`profile-fiche-push.ts`), puis son signal. Un geste qui ne change
 * aucun champ de la fiche (un album à la une réordonné) passe `false` : le signal seul, sans
 * recomposer la fiche de chaque lecteur.
 */
export async function announceProfileChanged(
  fastify: FastifyInstance,
  params: { readonly userId: string; readonly pushFiche?: boolean },
): Promise<void> {
  const io = resolveSocketIO(fastify);
  if (!io) return;
  try {
    const readers = await profileChangedAudience(fastify.prisma, params.userId);
    if (params.pushFiche === false) {
      await emitProfileChanged({ io, prisma: fastify.prisma }, { userId: params.userId, readers });
      return;
    }
    await pushFicheThenSignal(fastify, io, { userId: params.userId, readers });
  } catch (error) {
    logWarn(fastify.log, `[PROFILE_CHANGED] emit failed (userId=${params.userId})`, error);
  }
}
