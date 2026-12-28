/**
 * Le PÉRIMÈTRE du lecteur dans `GET /conversations` — les clauses qui disent ce
 * que CE lecteur voit de la liste, extraites de `core-list.ts` (budget de taille).
 */
import type { Prisma, PrismaClient } from '@meeshy/shared/prisma/client';
import { EXTERNAL_CONVERSATION_TYPE } from '@meeshy/shared/types/external-conversation';
import { conversationIdsWith, idAmong, rolesByConversation } from '../../../services/conversations/memberConversations';
import { viewerRequestClause, type MessageRequestListMode } from '../../../services/messaging/messageRequests';
import { idParts } from '../../../utils/read-by-ids';
import { PARTICIPATION_VIVANTE } from './access-control';

/**
 * LE PÉRIMÈTRE DE BASE : la participation qui donne à CE lecteur le droit d'ouvrir
 * une conversation. `resolveListScope` la lit, puis nomme les conversations trouvées.
 *
 * Extraite de `core-list.ts` par #20209, et pas seulement pour le budget de
 * taille : tant que cette clause vivait dans un littéral inline, aucun témoin
 * ne pouvait la CAPTURER — il ne pouvait qu'en recopier la forme, et **un
 * verdict posé sur une copie décrit la LOI, pas le site**. Exportée, elle
 * s'exerce.
 *
 * Deux choses que cette clause doit tenir ensemble, et c'est pourquoi elle est
 * UNE fonction :
 *
 * 1. **La PARTICIPATION VIVANTE, par `AND` et JAMAIS par étalement.** La
 *    clause porte déjà une clé `OR` (le `deletedForMe` ci-dessous) :
 *    `...PARTICIPATION_VIVANTE` l'ÉCRASERAIT en silence — le seul piège
 *    d'`unsetOrNull` (`utils/prisma-unset.ts`) — et ferait disparaître de la
 *    liste toute conversation dont la ligne héritée ne porte pas le champ.
 *    Sous `isActive` nu, la conversation dont un membre est EXCLU figurait
 *    encore dans sa liste principale : quatrième genre de porte keyée sur
 *    l'appelant (#20155), l'appelant nommé dans un FILTRE DE RELATION, que le
 *    balayage des audiences ne traverse pas — par décision écrite, et juste
 *    pour ce qu'il mesure.
 * 2. **`deletedForMe` nul OU ABSENT.** Sans le `isSet: false` (filtre
 *    MongoDB-only de Prisma), les documents `Participant` hérités qui ne
 *    possèdent pas le champ du tout — créés avant l'introduction du concept,
 *    10 documents sur 716 dans l'instance de production du 2026-05-11 —
 *    étaient exclus de la liste, et les tête-à-tête correspondants
 *    disparaissaient même après un tiré-pour-rafraîchir. Un `NOT: { not: null }`
 *    ou un `deletedForMe: null` simple ont la même limite : ils ne matchent que
 *    les champs présents avec valeur nulle.
 */
export const listedParticipation = (userId: string): Prisma.ParticipantWhereInput => ({
  userId,
  AND: [PARTICIPATION_VIVANTE],
  OR: [{ deletedForMe: null }, { deletedForMe: { isSet: false } }],
});

// #14644 — un groupe neuf est silencieux comme un tête-à-tête : `group` est
// soumis à la même règle. Un groupe d'avant ce lot n'a pas le champ ⇒ visible.
const SILENT_TYPES = ['direct', 'group'];

const namedConversations = (ids: readonly string[]): Prisma.ConversationWhereInput[] => (ids.length > 0 ? [{ id: { in: [...ids] } }] : []);

const NOT_SILENT: readonly Prisma.ConversationWhereInput[] = [
  { type: { notIn: SILENT_TYPES } },
  { OR: [{ NOT: { firstMessageSentAt: null } }, { firstMessageSentAt: { isSet: false } }] },
];

/**
 * Visibilité DM vide — Prisme design doc 2026-08-04. Posée APRÈS le bloc
 * `withUserId` (qui reconstruit `participants` / `AND`) pour ne jamais être
 * écrasée par lui : un OR à la racine se combine par ET implicite avec eux.
 *
 * `NOT: { firstMessageSentAt: null }` seul ne matche PAS les documents où le
 * champ est ABSENT sur le connecteur MongoDB de Prisma (il ne matche que
 * présent-et-non-nul) — il exclurait donc à tort tout DM legacy (créé avant
 * cette migration, jamais rattrapé). Les deux branches sont nécessaires : déjà
 * posé (message envoyé) OU absent (legacy) ⇒ visible. Aucun créateur
 * identifiable ⇒ comportement d'avant.
 *
 * `ownIds` (#26042) : les conversations où ce lecteur a écrit une ligne que l'autre ne voit pas. Elle ne les démarre
 * pas (la ligne partagée ne bouge pas), mais lui, il les voit.
 */
export const emptyDirectVisibility = (userId: string, ownIds: readonly string[] = []): Prisma.ConversationWhereInput[] => [
  ...NOT_SILENT,
  { participants: { some: { userId, role: 'creator' } } },
  { participants: { none: { role: 'creator' } } },
  ...namedConversations(ownIds),
];

type ScopeReader = Pick<PrismaClient, 'participant' | 'conversation'>;

/**
 * La MÊME règle qu'`emptyDirectVisibility`, pour des conversations déjà nommées :
 * les deux conditions sur le créateur sont résolues d'avance, et seulement pour
 * les conversations silencieuses, presque toujours aucune.
 */
export async function resolvedEmptyDirectVisibility(
  prisma: ScopeReader,
  { userId, conversationIds, ownIds }: { readonly userId: string; readonly conversationIds: readonly string[]; readonly ownIds: readonly string[] },
): Promise<Prisma.ConversationWhereInput[]> {
  const own = ownIds.filter((id) => conversationIds.includes(id));
  const silent = conversationIds.length === 0 ? [] : await prisma.conversation.findMany({
    where: { id: { in: [...conversationIds] }, type: { in: SILENT_TYPES }, firstMessageSentAt: null },
    take: conversationIds.length,
    select: { id: true },
  });
  if (silent.length === 0) return [...NOT_SILENT, ...namedConversations(own)];
  const silentIds = silent.map((row) => row.id);
  const [created, createdByViewer] = await Promise.all([
    conversationIdsWith(prisma, { conversationId: { in: silentIds }, role: 'creator' }),
    conversationIdsWith(prisma, { conversationId: { in: silentIds }, role: 'creator', userId }),
  ]);
  const shown = silentIds.filter((id) => createdByViewer.includes(id) || !created.includes(id));
  return [...NOT_SILENT, ...namedConversations([...shown, ...own])];
}

type ListViewer = { readonly userId: string; readonly withUserId?: string; readonly requests?: MessageRequestListMode };

/**
 * Les participations qu'une conversation doit TOUTES porter pour entrer dans la
 * liste : celle du lecteur (`own`, où son rang se lit) et les autres.
 *
 * `withUserId` cherche une PAIRE nommée : ses deux conditions restent larges
 * (#20209, « les filtres délibérément larges le restent »).
 *
 * #14107 — la boîte de demandes : `exclude` = la liste principale, `only` /
 * `filtered` = les demandes du lecteur. Absent = tout, comme avant le lot (un
 * ancien client et le web ne perdent rien).
 */
export const listParticipations = ({ userId, withUserId, requests }: ListViewer): {
  readonly own: Prisma.ParticipantWhereInput;
  readonly others: readonly Prisma.ParticipantWhereInput[];
} => ({
  own: withUserId ? { userId, isActive: true } : listedParticipation(userId),
  others: [
    ...(withUserId ? [{ userId: withUserId, isActive: true }] : []),
    ...(requests ? [{ userId, isActive: true, ...viewerRequestClause(requests) }] : []),
  ],
});

export type ViewerListScope = {
  /** Des `where` complets et disjoints qui, réunis, font la liste (`idParts`) : au moins un, même vide. */
  readonly parts: readonly Prisma.ConversationWhereInput[];
  /** Les conversations que nomme chaque part, dans le même ordre. */
  readonly named: readonly (readonly string[])[];
  /** Le rang du lecteur dans chaque conversation de sa liste. */
  readonly roleIn: ReadonlyMap<string, string>;
};

/** Ce que CE lecteur voit de la liste, ses conversations NOMMÉES : aucune lecture ne parcourt celles des autres. */
export async function resolveListScope(
  prisma: ScopeReader,
  { ownIds, ...viewer }: ListViewer & { readonly ownIds: readonly string[] },
): Promise<ViewerListScope> {
  const { own, others } = listParticipations(viewer);
  const [roleIn, ...otherIds] = await Promise.all([
    rolesByConversation(prisma, own),
    ...others.map((where) => rolesByConversation(prisma, where)),
  ]);
  const conversationIds = [...roleIn.keys()].filter((id) => otherIds.every((ids) => ids.has(id)));
  const groups = conversationIds.length > 0 ? idParts(conversationIds) : [[]];
  const parts = await Promise.all(groups.map(async (part) => ({
    isActive: true,
    id: idAmong(part),
    OR: await resolvedEmptyDirectVisibility(prisma, { userId: viewer.userId, conversationIds: part, ownIds }),
  })));
  return { parts, named: groups, roleIn };
}

/** Les salons qui se trouvent sans en être membre. */
const OPEN_TYPES = ['public', 'global'];

type SearchRequest = {
  readonly userId: string;
  /** Le texte cherché, comparé à la conversation elle-même. */
  readonly text: Prisma.ConversationWhereInput;
  /** Les personnes dont le nom correspond. */
  readonly matchingUserIds: readonly string[];
  readonly ownIds: readonly string[];
};

/**
 * Le périmètre de `GET /conversations/search`, résolu par les participations
 * comme celui de la liste. Il garde ses propres conditions : une conversation
 * supprimée « pour moi » s'y retrouve, et un salon ouvert s'y trouve sans en
 * être membre.
 *
 * Des `where` qui, réunis, sont la réponse : les salons ouverts par leur texte,
 * les salons ouverts où siège une personne trouvée, et les conversations du
 * lecteur. Un salon ouvert dont il est membre peut répondre à deux d'entre eux.
 *
 * #20209 — la PARTICIPATION VIVANTE : sans elle, un membre EXCLU retrouvait par
 * la recherche la conversation dont il est banni, et son contenu indexé avec.
 */
export async function resolveSearchParts(prisma: ScopeReader, { userId, text, matchingUserIds, ownIds }: SearchRequest): Promise<readonly Prisma.ConversationWhereInput[]> {
  const open = { type: { in: OPEN_TYPES } };
  const seats: Prisma.ParticipantWhereInput = { userId: { in: [...matchingUserIds] }, isActive: true };
  const [mine, matched, matchedInOpen] = await Promise.all([
    conversationIdsWith(prisma, { userId, ...PARTICIPATION_VIVANTE }),
    ...(matchingUserIds.length === 0 ? [] : [conversationIdsWith(prisma, seats), conversationIdsWith(prisma, { ...seats, conversation: open })]),
  ]);
  const held = new Set(mine);
  const found = new Set(matched);
  const foundElsewhere = (matchedInOpen ?? []).filter((id) => !held.has(id));
  return [
    { ...open, AND: [text] },
    ...idParts(foundElsewhere).map((part) => ({ ...open, id: { in: part } })),
    ...await Promise.all(idParts(mine).map(async (part) => ({
      id: { in: part },
      OR: await resolvedEmptyDirectVisibility(prisma, { userId, conversationIds: part, ownIds }),
      AND: [{ OR: [text, ...namedConversations(part.filter((id) => found.has(id)))] }],
    }))),
  ];
}

/**
 * #17117 / #9223 — une conversation `external` n'est servie qu'au client qui
 * annonce le jeton `external-conversations` : un client publié avant ce type
 * reçoit EXACTEMENT la liste d'avant. Posée dans un `AND` ; `type` est
 * un champ requis, présent sur tout document, donc la négation n'écarte rien d'autre.
 */
export const externalVisibilityClauses = (announcesExternal: boolean): Prisma.ConversationWhereInput[] =>
  announcesExternal ? [] : [{ type: { not: EXTERNAL_CONVERSATION_TYPE } }];
