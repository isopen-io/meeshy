/**
 * Les deux orchestrateurs BATCHÉS du non-lu, extraits de
 * `MessageReadStatusService` (2 764 lignes, hors budget des 1 200 — CLAUDE.md :
 * « un fichier déjà hors budget reste interdit d'ajout : on extrait d'abord,
 * on ajoute ensuite »), dans le même mouvement que `readUnreadCount`
 * (`./unreadCountOfParticipant`, #9630) et pour la même raison.
 *
 * Ils restent ce que leur doc-comment dit : deux orchestrateurs autour du MÊME
 * cœur de calcul (`computeUnreadCounts`, `./unreadCountsCore` — #7199), batchés
 * sur deux AXES différents — le PARTICIPANT ici (une conversation, N
 * participants ; alimente `conversation:unread-updated`), la CONVERSATION là
 * (un lecteur, N conversations ; alimente la liste, l'instantané de
 * reconnexion et la pastille d'app).
 *
 * Ce que l'extraction a changé, et c'est #20825 : les deux rendent désormais
 * un `UnreadCountOutcomes` — un compteur PAR CLÉ, ou l'aveu qu'il n'a pas été
 * calculé. Le repli d'affichage à zéro n'a pas disparu, il a changé de
 * propriétaire : `displayUnreadCounts` le sert à qui le demande, et les quatre
 * émetteurs de pastille ne le demandent pas.
 */

import type { PrismaClient } from "@meeshy/shared/prisma/client";
import { logger } from "../utils/logger";
import {
  NO_PERSONAL_HIDING,
  loadPersonalHistoryHidingByConversation,
  loadPersonalHistoryHidingByUser,
} from './personalHistoryFilter';
import { READ_FLOOR_SELECT, readFloorOf } from './messaging/readFloor';
import { computeUnreadCounts, unreadFloorFor } from './unreadCountsCore';
import {
  UNREAD_COUNT_UNAVAILABLE,
  type UnreadCountOutcome,
  type UnreadCountOutcomes,
} from './unreadCountOutcome';

/**
 * Batched variant for multiple participants in the same conversation.
 *
 * Fires on the hottest path — `_updateUnreadCounts` calls this on EVERY `message:new`
 * for every recipient. Thin orchestrator around the ONE shared calculation
 * (`computeUnreadCounts`, `./unreadCountsCore` — #7199): this method's only job is to
 * batch-load what is specific to ITS axis — cursors + personal hiding keyed by
 * PARTICIPANT, since every participant here shares the same conversation — into
 * `UnreadFloor[]` (via `unreadFloorFor`), then hand them to the same counting core
 * `getUnreadCountsForUser` also calls. Before #7199 the two methods computed this
 * independently (a `findMany` + binary search here, N `message.count()` there);
 * see the module doc-comment of `unreadCountsCore.ts` for why that mattered — this
 * method feeds `conversation:unread-updated`, the live push, while
 * `getUnreadCountsForUser` feeds the list, and a badge that changes value depending
 * on which path last spoke is worse than either alone.
 *
 * Personal hiding is loaded IN PARALLEL with the cursors (2 extra indexed queries,
 * zero extra latency, and none at all for a conversation whose participants are all
 * anonymous — the normal shape behind a share link).
 *
 * Returns a Map<participantId, unreadCount>. Accepts pre-resolved participant rows
 * (id + userId + joinedAt) to avoid redundant participant lookups.
 */
export async function readUnreadCountsForParticipants(
prisma: PrismaClient,
participants: ReadonlyArray<{ id: string; userId?: string | null; joinedAt: Date | null }>,
conversationId: string
): Promise<UnreadCountOutcomes> {
  if (participants.length === 0) return new Map();

  try {
    const participantIds = participants.map((p) => p.id);

    // Batch fetch all cursors in a single query, alongside the personal hiding of
    // every participant who owns an account. Both are needed before the message
    // query — the cut-off narrows its lower bound — so they run together.
    const [cursors, hidingByUser] = await Promise.all([
      prisma.conversationReadCursor.findMany({
        where: { participantId: { in: participantIds }, conversationId },
        select: { participantId: true, ...READ_FLOOR_SELECT },
      }),
      loadPersonalHistoryHidingByUser(prisma, {
        userIds: participants.map((p) => p.userId),
        conversationId,
      }),
    ]);
    // Plancher = la loi, pas l'idiome (#19299). Il était retapé SIX fois en
    // production, chaque fois avec le commentaire qui l'explique — et deux
    // sites ne l'avaient pas : le dépôt SAVAIT, et les deux sites qui
    // comptaient ne le savaient pas.
    const cursorMap = new Map(
      cursors.map((c) => [c.participantId, readFloorOf(c)])
    );

    const floors = participants.map((p) =>
      unreadFloorFor(
        p,
        cursorMap.get(p.id) ?? null,
        (p.userId ? hidingByUser.get(p.userId) : undefined) ?? NO_PERSONAL_HIDING
      )
    );

    return await computeUnreadCounts(prisma, conversationId, floors);
  } catch (error) {
    logger.error("[MessageReadStatus] Error batch-computing unread counts", error);
    // L'aveu, jamais un zéro (#20825) : cette passe n'a rien mesuré.
    return new Map(participants.map((p) => [p.id, UNREAD_COUNT_UNAVAILABLE]));
  }
}

/**
 * Calcule le unreadCount pour plusieurs conversations d'un utilisateur.
 *
 * Orchestrateur symétrique de `getUnreadCountsForParticipants` autour du MÊME calcul
 * partagé (`computeUnreadCounts` — #7199) : ici l'axe batché est la CONVERSATION (un
 * utilisateur, N conversations) plutôt que le PARTICIPANT (une conversation, N
 * participants). Curseurs et masquage personnel restent chargés PAR CONVERSATION —
 * ce que `loadPersonalHistoryHidingByConversation` sait déjà faire en 2 requêtes
 * batchées, contrat inchangé — puis chaque conversation appelle le calcul séparément
 * (en parallèle, `Promise.all`) : `computeUnreadCounts` porte sur UNE conversation à
 * la fois, sa borne `message.findMany` ne se partage pas entre conversations
 * différentes.
 *
 * Le masquage personnel est chargé PAR CONVERSATION : une coupure d'historique
 * appartient à un couple (utilisateur, conversation), jamais à l'utilisateur seul.
 * Appliquer la coupure d'une conversation aux autres viderait des badges qui n'ont
 * rien à se reprocher.
 *
 * Returns 0 for any conversation in which the participant cannot be resolved.
 */
export async function readUnreadCountsForUser(
prisma: PrismaClient,
userId: string,
conversationIds: string[]
): Promise<UnreadCountOutcomes> {
  if (conversationIds.length === 0) return new Map();
  try {
    // Pré-rempli à l'AVEU, pas à zéro : une conversation dont la participation
    // ne se résout pas n'a pas été MESURÉE. Les quatre appelants ne passent que
    // des conversations dont le lecteur EST membre (`GET /conversations`, la
    // recherche, l'instantané de reconnexion, la pastille d'app), donc une
    // non-résolution est un retard de réplique ou une course avec un join —
    // l'`unknown` de la règle à trois états du cycle 127, jamais un fait.
    const unreadCounts = new Map<string, UnreadCountOutcome>();
    conversationIds.forEach((id) => unreadCounts.set(id, UNREAD_COUNT_UNAVAILABLE));

    // 1. Batch participant lookup for this user across all conversations
    const participants = await prisma.participant.findMany({
      where: {
        conversationId: { in: conversationIds },
        isActive: true,
        OR: [{ id: userId }, { userId }],
      },
      select: { id: true, userId: true, conversationId: true, joinedAt: true },
    });

    if (participants.length === 0) return unreadCounts;

    // 2. Batch cursor lookup for all resolved participants, alongside the
    // personal hiding of each conversation — neither depends on the other, and
    // both must land before the counts.
    //
    // `userId` peut être un Participant.id (appelant anonyme) : la résolution
    // passe par la ligne Participant, seule à connaître le compte réel. Un
    // participant sans compte ne possède ni préférence ni suppression
    // personnelle — la recherche est alors sautée entièrement.
    const participantIds = participants.map((p) => p.id);
    const resolvedUserId = participants.find((p) => p.userId)?.userId ?? null;
    const [cursors, hidingByConversation] = await Promise.all([
      prisma.conversationReadCursor.findMany({
        where: { participantId: { in: participantIds } },
        select: { participantId: true, ...READ_FLOOR_SELECT },
      }),
      loadPersonalHistoryHidingByConversation(prisma, {
        userId: resolvedUserId,
        conversationIds: participants.map((p) => p.conversationId),
      }),
    ]);
    // Plancher = la loi, pas l'idiome (#19299). Il était retapé SIX fois en
    // production, chaque fois avec le commentaire qui l'explique — et deux
    // sites ne l'avaient pas : le dépôt SAVAIT, et les deux sites qui
    // comptaient ne le savaient pas.
    const cursorMap = new Map(
      cursors.map((c) => [c.participantId, readFloorOf(c)])
    );

    // 3. Un participant par conversation dans ce chemin (résolution ci-dessus,
    // OR id/userId) — grouper reste correct si jamais deux lignes visaient la
    // même conversation (la dernière conversation calculée gagne, comme l'ancien
    // `unreadCounts.set` appelé en boucle).
    const byConversation = new Map<string, typeof participants>();
    for (const p of participants) {
      const bucket = byConversation.get(p.conversationId);
      if (bucket) bucket.push(p);
      else byConversation.set(p.conversationId, [p]);
    }

    // 4. Une conversation = un appel au calcul partagé, tous en parallèle.
    await Promise.all(
      Array.from(byConversation.entries()).map(async ([conversationId, group]) => {
        const floors = group.map((p) =>
          unreadFloorFor(
            p,
            cursorMap.get(p.id) ?? null,
            hidingByConversation.get(p.conversationId) ?? NO_PERSONAL_HIDING
          )
        );
        const counts = await computeUnreadCounts(prisma, conversationId, floors);
        for (const p of group) {
          // `?? UNREAD_COUNT_UNAVAILABLE`, jamais `?? 0` : une clé absente de
          // la réponse du cœur est une absence de MESURE, et la pré-remplir à
          // l'aveu ci-dessus serait annulé par un zéro posé ici (#20825).
          unreadCounts.set(conversationId, counts.get(p.id) ?? UNREAD_COUNT_UNAVAILABLE);
        }
      })
    );

    return unreadCounts;
  } catch (error) {
    logger.error("[MessageReadStatus] Error getting unread counts for user", error);
    // Une carte VIDE disait déjà « panne » à son seul lecteur attentif
    // (`conversationUnreadBadge`, qui compare les tailles) — mais ses deux
    // autres lecteurs la lisaient « rien de non lu », et le repli PAR
    // CONVERSATION ci-dessus la rendait COMPLÈTE de zéros, donc invisible à
    // cette comparaison. L'aveu est désormais porté par les clés demandées
    // (#20825).
    return new Map(conversationIds.map((id) => [id, UNREAD_COUNT_UNAVAILABLE]));
  }
}
