import { withTimeout } from '../../utils/with-timeout';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { READER_PARTICIPATION_SELECT } from '../readerParticipation';

/**
 * G3 (#7218, Refs #7001) — `aps.badge` compte les CONVERSATIONS non lues
 * du destinataire, jamais les notifications ni la somme de leurs messages.
 *
 * **D-L1** (`docs/superpowers/specs/2026-09-21-lecture-et-accuses-design.md`
 * § 3) : « le badge d'icône compte les CONVERSATIONS non lues (hors
 * muettes), comme l'app iOS et comme WhatsApp ». Une conversation à douze
 * messages non lus pèse UN, exactement comme `countUnreadConversations`
 * côté web-v2 (`apps/web/src/lib/view/use-app-badge.ts:36-45`, W4/#7221).
 *
 * **Le non-lu se DEMANDE à `getUnreadCountsForUser`, jamais au champ
 * dénormalisé `ConversationReadCursor.unreadCount`.** Ce champ n'est écrit
 * qu'à `0` par l'avance de curseur (`MessageReadStatusService:638,657`) et à
 * `1` par le geste « marquer non lu » (`routes/conversations/messages-read-status.ts:289`)
 * — il n'est JAMAIS incrémenté à l'arrivée d'un message. Le lire ferait un
 * badge qui ne compte que les conversations marquées non lues À LA MAIN :
 * zéro pour l'immense majorité des destinataires, c'est-à-dire l'inverse du
 * critère. `getUnreadCount` le dit depuis son propre doc-comment
 * (`MessageReadStatusService:170-176`, « intentionally ignored »), et c'est
 * la MÊME fonction qui alimente `unreadCountMap` de `GET /conversations`
 * (`routes/conversations/core-list.ts:487-490`) — donc la même valeur que la
 * liste, que web-v2 projette ensuite en badge. Une seule loi du non-lu, un
 * seul nombre : deux chemins produiraient un badge qui change de valeur
 * selon celui qui a parlé en dernier.
 *
 * Le masquage personnel (historique effacé, messages retirés de sa propre
 * vue) voyage avec ce calcul : un badge qui compte ce que la liste refuse
 * d'afficher est un badge que le défilement ne peut pas éteindre.
 *
 * Les conversations muettes sortent AVANT le comptage : elles ne doivent pas
 * gonfler l'agrégat qu'on les a mises en sourdine pour faire taire (même
 * borne que `ConversationReadLedger.total(excludingOpen:excludingMuted:)`),
 * et les écarter d'abord épargne au passage leur comptage.
 *
 * **Écart avec iOS, consigné et non bloquant** : `ConversationReadLedger`
 * (`packages/MeeshySDK/Sources/MeeshySDK/Store/ConversationReadLedger.swift:272-281`)
 * SOMME aujourd'hui `unreadCount` (un compte de MESSAGES). #7236
 * (décision-produit, ouverte) demande l'arbitrage porteur ; ce lot tranche à
 * la lettre de D-L1.
 *
 * COÛT : quelques lectures par destinataire, quel que soit le nombre de ses
 * conversations (`measureUnreadCountsAcross` compte par lot, #26453), et au
 * plus `UNREAD_STATES_IN_FLIGHT` destinataires à la fois.
 *
 * Lève quand le non-lu est indisponible — voir `assertComplete` plus bas :
 * l'appelant omet alors le badge (le push part sans `aps.badge`) plutôt que
 * d'en servir un à `0`, qui EFFACERAIT l'icône du destinataire.
 */
export async function computeConversationUnreadBadge(
  prisma: PrismaClient,
  userId: string
): Promise<number> {
  return (await computeConversationUnreadState(prisma, userId)).badge;
}

/**
 * Le non-lu du destinataire en UNE lecture : le `badge` (conversations non
 * lues, hors muettes — ce que `computeConversationUnreadBadge` rend) et, par
 * conversation NON MUETTE, son nombre de MESSAGES non lus (#18910,
 * android-systeme-7). Le second alimente `data.conversationUnread` du push, que
 * le registre de non-lus d'Android indexe par conversation : même carte, donc
 * aucune seconde requête, et jamais deux nombres qui divergent.
 *
 * Une conversation muette est absente de la carte : ni badge ni compteur.
 */
export type ConversationUnreadState = {
  readonly badge: number;
  readonly byConversation: ReadonlyMap<string, number>;
};

/**
 * Combien de destinataires se comptent à la fois, pour TOUTE la passerelle. La borne vit ici, dans ce qui coûte : un
 * push part sans être attendu, donc celle de l'éventail (`NOTIFICATION_FANOUT_CONCURRENCY`) ne retient pas ce calcul,
 * et un message dans un grand groupe le lançait une fois par membre (#26453). Huit : au-dessus, trois cents
 * destinataires ne finissent pas plus tôt et leurs voisins attendent plus.
 */
export const UNREAD_STATES_IN_FLIGHT = 8;

/** Une lecture qui ne revient plus rend sa place : ce push part sans pastille, les suivants gardent la leur. */
const TURN_MS = 15_000;

let free = UNREAD_STATES_IN_FLIGHT;
const waiting: Array<() => void> = [];

async function inTurn<T>(run: () => Promise<T>): Promise<T> {
  if (free > 0) free -= 1;
  else await new Promise<void>((resolve) => { waiting.push(resolve); });
  try {
    return await withTimeout(run(), TURN_MS, 'conversation unread state');
  } finally {
    const next = waiting.shift();
    if (next) next();
    else free += 1;
  }
}

export const computeConversationUnreadState = (prisma: PrismaClient, userId: string): Promise<ConversationUnreadState> =>
  inTurn(() => readConversationUnreadState(prisma, userId));

async function readConversationUnreadState(
  prisma: PrismaClient,
  userId: string
): Promise<ConversationUnreadState> {
  const none: ConversationUnreadState = { badge: 0, byConversation: new Map() };
  const [participants, mutedRows] = await Promise.all([
    // #14107 (audit M4) — une demande de message en attente ne compte pas : elle
    // ne sonne pas, son badge ne doit pas l'annoncer non plus.
    prisma.participant.findMany({
      where: { userId, isActive: true, OR: [{ messageRequestAt: null }, { messageRequestAt: { isSet: false } }] },
      select: READER_PARTICIPATION_SELECT,
    }),
    prisma.userConversationPreferences.findMany({
      where: { userId, isMuted: true },
      select: { conversationId: true },
    }),
  ]);

  if (participants.length === 0) return none;

  const mutedConversationIds = new Set(mutedRows.map((row) => row.conversationId));
  const conversationIds = [
    ...new Set(
      participants
        .map((participant) => participant.conversationId)
        .filter((conversationId) => !mutedConversationIds.has(conversationId))
    ),
  ];
  if (conversationIds.length === 0) return none;

  // Import PARESSEUX, comme `GET /conversations` le fait du même service
  // (`routes/conversations/core-list.ts:487`) : `MessageReadStatusService`
  // tire un graphe de modules entier (consommation média, journalisation
  // enrichie) qu'un producteur de notification n'a aucune raison de charger
  // avant d'en avoir besoin.
  const { MessageReadStatusService } = await import('../MessageReadStatusService.js');
  const measured = await new MessageReadStatusService(prisma).measureUnreadCountsForUser(
    userId,
    conversationIds,
    participants
  );

  // Ce site DÉFENDAIT déjà la bonne propriété — « une panne ne doit pas se lire
  // *plus rien de non lu* » — mais par un SUBSTITUT : la TAILLE de la carte. Le
  // substitut est juste dans un sens (une carte vide est bien une panne) et
  // FAUX dans l'autre, et c'est le défaut de #20825 : le `catch` du calcul
  // d'UNE conversation rend des zéros AUX BONNES CLÉS, donc une carte de taille
  // parfaite qui ne prouve rien. L'icône du destinataire tombait alors à sa
  // valeur « plus rien », poussée par le serveur, sur un accroc base.
  //
  // Le verdict remplace le substitut. On lève : l'appelant omet le badge, et le
  // client garde la valeur qu'il tient déjà.
  if (!measured.complete || measured.counts.size < conversationIds.length) {
    throw new Error('conversation unread counts unavailable');
  }

  const unreadByConversation = new Map(measured.counts);
  return { badge: [...unreadByConversation.values()].filter((unread) => unread > 0).length, byConversation: unreadByConversation };
}

/**
 * Ce qu'un push de notification emprunte au non-lu : le `badge` et le non-lu de
 * SA conversation, best-effort. Une panne rend `{}` — le push part sans
 * pastille ni compteur plutôt qu'avec un « 0 » qui effacerait l'icône.
 */
export async function conversationUnreadOf(
  prisma: PrismaClient,
  userId: string,
  conversationId: string | null | undefined
): Promise<{ readonly badge?: number; readonly conversationUnread?: number }> {
  try {
    const state = await computeConversationUnreadState(prisma, userId);
    const conversationUnread = conversationId ? state.byConversation.get(conversationId) : undefined;
    return { badge: state.badge, ...(conversationUnread !== undefined ? { conversationUnread } : {}) };
  } catch {
    return {};
  }
}
