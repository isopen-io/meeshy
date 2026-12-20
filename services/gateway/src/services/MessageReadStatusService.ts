/**
 * Service de gestion des statuts de lecture/réception des messages
 *
 * Architecture hybride (Cursor + per-message freeze):
 * - ConversationReadCursor: index rapide du front de lecture/livraison
 *   (`lastReadAt`/`lastDeliveredAt`) — sert au comptage des non-lus.
 * - MessageStatusEntry: date FIGÉE (write-once) de livraison/réception/lecture
 *   PAR message PAR participant, capturée la première fois que le message
 *   franchit le front. Garantit la précision absolue : la date affichée d'un
 *   message ne suit plus le curseur mobile (qui ré-avance à chaque ouverture).
 *   Cf. `freezeMessageStatus` (écriture) + `getMessageStatusDetails` (lecture,
 *   l'entrée figée prime, fallback curseur pour le legacy non figé).
 * - AttachmentStatusEntry est conservé pour le suivi granulaire des médias (audio écouté, vidéo vue).
 */

import { readDedupKey, receivedDedupKey } from './messaging/readStatusDedupKey';
import { sharesTrace } from '@meeshy/shared/utils/trace-visibility';
import { nominativeTraceOptOuts } from './traces/traceSharing';
import { PrismaClient } from "@meeshy/shared/prisma/client";
import { MessageMediaConsumptionService, type MediaConsumptionServed } from './MessageMediaConsumptionService';
// `withRetry` a suivi ses cinq appelants dans le module de consommation média
// (#4605) ; le sixième, ici, l'importe. Le helper n'a pas de domaine — il
// rejoue une transaction sur conflit d'écriture — donc il vit là où il sert le
// plus, jamais dupliqué.
import { resolveParticipantAvatar } from '@meeshy/shared/utils/participant-helpers';
import { enhancedLogger } from '../utils/logger-enhanced';
import { unsetOrNull } from '../utils/prisma-unset';
import { computeContiguousPrefix, computeRecipientCount, resolveCursorDeliveredAt, resolveReadAt, resolveReceivedAt } from '../utils/read-exactness';
import { getExactReadTrackingCutover } from '../config/read-exactness-config';
import { loadPrivacyPreferencesCached } from './preferences/privacy-cache';
import {
  NO_PERSONAL_HIDING,
  provenPersonalHistoryHidingByConversation,
  provenPersonalHistoryHidingByUser,
} from './personalHistoryFilter';
// Le calcul de non-lu, UNE fois (#7199) : `getUnreadCountsForParticipants` et
// `getUnreadCountsForUser` en sont deux orchestrateurs autour du MÊME cœur —
// voir le doc-comment du module.
import { measureUnreadCounts, unreadFloorFor } from './unreadCountsCore';
import { measureUnreadCount } from './unreadCountOfParticipant';
import {
  unreadCountsMeasured,
  unreadCountsPartlyProven,
  unreadCountsUnproven,
  type MeasuredUnreadCount,
  type MeasuredUnreadCounts,
} from './unreadVerdict';
import { withoutCaptureNotices } from './messaging/captureNoticeVisibility';
import {
  freezeMessageStatus,
  type FreezeMessageStatusParams,
} from './messaging/freezeMessageStatus';
import { cascadeReadToDelivered } from './messaging/readDeliveryCascade';
import {
  DELIVERY_FLOOR_SELECT,
  deliveryFloorOf,
} from './messaging/deliveryFloor';
import {
  READ_FLOOR_SELECT,
  readFloorOf,
} from './messaging/readFloor';
import {
  parsePlaybackTrace,
  traceCoverage,
} from '../utils/playback-trace';
import { languageBreakdown } from '../utils/viewed-languages';
import { coveredDurationMs } from '../utils/playback-segments';
// #4179 — le plancher d'historique borne déjà `GET /conversations/:id/status`
// (messages-advanced.ts) ; les trois autres lecteurs d'accusés de CE service ne
// l'appliquaient pas, alors qu'un accusé NOMINATIF (qui a reçu/lu, et quand) EST
// de l'historique au même titre que le texte. `applyHistoryFloor` est la même
// fonction pure que celle déjà éprouvée par `/status` et `threads.ts` : on la
// RÉUTILISE, on ne réécrit pas la règle une quatrième fois.
import { applyHistoryFloor } from './historyFloor';
import { guardedInterval } from '../utils/guarded-timer';

// Logger dédié pour MessageReadStatusService
const logger = enhancedLogger.child({ module: 'MessageReadStatusService' });

/**
 * Borne du balayage cherchant jusqu'où un curseur peut avancer — LECTURE et
 * LIVRAISON (#18731). Protège d'un scan non maîtrisé sur une conversation très
 * en retard : le curseur rattrapera au passage suivant.
 */
const EXACT_CURSOR_SCAN_LIMIT = 500;



// A MongoDB ObjectId hex string is chronologically sortable only to the SECOND
// (leading 4 bytes = creation timestamp); its next 5 bytes are per-process
// random. Two messages created in the same second on DIFFERENT gateway
// processes therefore sort by string in an order unrelated to real recency, so
// the cursor-advance freshness guard orders by the message's `createdAt`
// (millisecond precision) instead — see `buildCursorFreshnessGuard`. Only
// applied when the candidate id looks like a real ObjectId — non-conforming ids
// (tests, legacy data) skip the guard so behavior is unchanged for callers that
// don't use ObjectIds (matches the field's pre-atomic-guard behavior).
const OBJECT_ID_RE = /^[0-9a-f]{24}$/i;

type CursorIdField = "lastDeliveredMessageId" | "lastReadMessageId";
type CursorCreatedAtField =
  | "lastDeliveredMessageCreatedAt"
  | "lastReadMessageCreatedAt";

const CREATED_AT_FIELD_FOR: Record<CursorIdField, CursorCreatedAtField> = {
  lastDeliveredMessageId: "lastDeliveredMessageCreatedAt",
  lastReadMessageId: "lastReadMessageCreatedAt",
};

/**
 * Builds the `OR` half of the cursor-advance `updateMany` WHERE — the atomic
 * freshness guard that decides whether an incoming receipt is newer than what
 * the cursor already records. Ordering is by the message's `createdAt`, NOT its
 * ObjectId hex order (which is only second-accurate and diverges across gateway
 * processes; see `OBJECT_ID_RE`).
 *
 * « Rien d'enregistré » s'écrit `unsetOrNull`, jamais `{ champ: null }`.
 * `_advanceCursor` CRÉE la ligne de curseur avec les seules colonnes de la
 * moitié qu'il avance : un curseur né d'un accusé de REMISE n'a aucune clé
 * `lastReadMessageId` ni `lastReadMessageCreatedAt`, et sur MongoDB une égalité
 * à `null` n'apparie pas une colonne ABSENTE (`utils/prisma-unset.ts`). Les
 * trois branches manquaient alors toutes les trois — la troisième aussi, un
 * `lt` n'appariant jamais une absence — et l'avance de lecture était rejetée
 * comme PÉRIMÉE sur un curseur qui n'avait jamais rien lu : `lastReadMessageId`
 * restait vide et le badge ne retombait pas (#7345, mesuré sur staging).
 *
 * Returns `null` when no guard applies (the caller then matches on
 * participant+conversation alone):
 *   - non-ObjectId ids (tests / legacy data), preserving the historical
 *     pre-guard behavior;
 *   - an ObjectId whose message could not be resolved to a `createdAt`, which
 *     falls back to the historical ObjectId-order guard rather than dropping it.
 */
export function buildCursorFreshnessGuard(params: {
  idField: CursorIdField;
  createdAtField: CursorCreatedAtField;
  messageId: string;
  messageCreatedAt: Date | null;
}): { OR: Array<Record<string, unknown>> } | null {
  const { idField, createdAtField, messageId, messageCreatedAt } = params;
  if (!OBJECT_ID_RE.test(messageId)) return null;

  if (!messageCreatedAt) {
    return { OR: [unsetOrNull(idField), { [idField]: { lt: messageId } }] };
  }

  return {
    OR: [
      // Brand-new cursor: nothing recorded yet.
      { AND: [unsetOrNull(createdAtField), unsetOrNull(idField)] },
      // Legacy cursor written before createdAt was tracked: fall back to the
      // ObjectId order it was recorded under, until this advance upgrades it.
      { AND: [unsetOrNull(createdAtField), { [idField]: { lt: messageId } }] },
      // The recorded message is strictly older (correct to the millisecond). A
      // same-instant sibling from another process is left for the next later
      // receipt to carry — a transient stall, never a rollback.
      { [createdAtField]: { lt: messageCreatedAt } },
    ],
  };
}

/**
 * Ce qu'un appelant de `markMessagesAsReceived` peut SAVOIR en plus du curseur
 * (#18614).
 *
 * `messageIds` nomme les messages RÉELLEMENT remis, quand l'appelant en a la
 * liste exacte. DEUX appelants sont dans ce cas :
 *
 *   • le **rejeu hors ligne**, qui refuse des entrées (émission qui lève,
 *     plancher d'historique, message mort) et dont la file évince d'autres à
 *     son plafond — ce qui est parti est un sous-ensemble STRICT de la fenêtre ;
 *   • la porte **`delivered`** de `receipts.ts` (#20084), que la NSE iOS et le
 *     service worker web appellent pour un destinataire **HORS LIGNE** qu'un
 *     push vient de réveiller. APNs ne gardant qu'une notification par
 *     appareil, un seul message est rapporté là où plusieurs ont été envoyés.
 *
 * Omettre la clé garde la FENÊTRE, qui est la sémantique juste des appelants
 * **en ligne** : `receipts.ts` par sa porte `received` (toute la conversation
 * en une passe), `messages-list.ts` (remise automatique à la lecture) et
 * `autoDeliverToOnlineRecipients`. Chez eux, tout ce qui précède EST arrivé.
 *
 * ⚠️ Ce doc-comment rangeait `receipts.ts` **en bloc** parmi les appelants en
 * ligne, et c'est ce qui a tenu le défaut de #20084 en vie : le fichier a DEUX
 * portes, dont l'une sert la population exactement INVERSE. Un appelant ne se
 * classe pas par son FICHIER mais par ce que sa porte sait de son lecteur —
 * « tout ce qui précède est arrivé » est une affirmation sur le RÉSEAU du
 * destinataire, jamais sur le module qui écrit.
 */
export type MarkReceivedScope = {
  readonly messageIds?: readonly string[];
};

export class MessageReadStatusService {
  /**
   * Cache statique pour éviter les appels multiples à markMessagesAsReceived/Read
   * Clé: `${userId}:${conversationId}:${type}` -> timestamp du dernier appel
   * TTL: 2 secondes (nettoyé automatiquement)
   */
  private static recentActionCache = new Map<string, number>();

  private static readonly DEDUP_TTL_MS = 2000;
  static {
    const handle = guardedInterval({ name: 'read-status-dedup-cache-cleanup', everyMs: 30_000, logger, run: () => MessageReadStatusService.cleanupDedupCache() });
    handle.unref?.();
  }

  /** La consommation des médias vit dans son module (#4605) ; ce service la RELAIE. */
  private readonly media: MessageMediaConsumptionService;

  constructor(private readonly prisma: PrismaClient) {
    this.media = new MessageMediaConsumptionService(prisma);
  }

  /**
   * Nettoie les entrées expirées du cache de déduplication
   */
  private static cleanupDedupCache(): void {
    const cleanupNow = Date.now();
    const keysToDelete: string[] = [];

    MessageReadStatusService.recentActionCache.forEach((timestamp, key) => {
      if (cleanupNow - timestamp > MessageReadStatusService.DEDUP_TTL_MS) {
        keysToDelete.push(key);
      }
    });

    keysToDelete.forEach((key) =>
      MessageReadStatusService.recentActionCache.delete(key)
    );
  }

  /**
   * Le non-lu d'UN participant dans UNE conversation — `readUnreadCount`
   * (`./unreadCountOfParticipant`), extrait de ce fichier hors budget (#9630).
   */
  async measureUnreadCount(
    participantIdOrUserId: string,
    conversationId: string
  ): Promise<MeasuredUnreadCount> {
    return measureUnreadCount(this.prisma, participantIdOrUserId, conversationId);
  }

  /**
   * La PROJECTION d'affichage — le nombre seul (#20825). Les lectures REST qui
   * rendent un entier n'ont rien à dire d'une ignorance ; un émetteur de
   * `conversation:unread-updated` en a tout à dire, et appelle
   * `measureUnreadCount`.
   */
  async getUnreadCount(
    participantIdOrUserId: string,
    conversationId: string
  ): Promise<number> {
    return (await this.measureUnreadCount(participantIdOrUserId, conversationId)).count;
  }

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
   * anonymous — the normal shape behind a share link). It goes through the door that
   * SERVES AND SAYS IT (#20873): the counts still travel, because this method's
   * projection feeds REST readers that cannot be silent, and `unproven` names the
   * participants whose badge is not a measure — so `conversation:unread-updated`,
   * which both clients copy authoritatively, withholds theirs.
   *
   * **`unproven` names only the participants who OWN an account.** The lookup filters
   * null `userId`s out before querying, so a participant without one has no row to
   * read and `NO_PERSONAL_HIDING` is their TRUE hiding whether the query answered or
   * not. Marking them would retract the badge of the whole share-link guest
   * population — the one `CLAUDE.md` notes has no recourse on iOS/Android — over a
   * read that never concerned them.
   *
   * Returns a Map<participantId, unreadCount>. Accepts pre-resolved participant rows
   * (id + userId + joinedAt) to avoid redundant participant lookups.
   */
  async measureUnreadCountsForParticipants(
    participants: ReadonlyArray<{ id: string; userId?: string | null; joinedAt: Date | null }>,
    conversationId: string
  ): Promise<MeasuredUnreadCounts> {
    if (participants.length === 0) return unreadCountsMeasured(new Map());

    try {
      const participantIds = participants.map((p) => p.id);

      // Batch fetch all cursors in a single query, alongside the personal hiding of
      // every participant who owns an account. Both are needed before the message
      // query — the cut-off narrows its lower bound — so they run together.
      const [cursors, hidingByUser] = await Promise.all([
        this.prisma.conversationReadCursor.findMany({
          where: { participantId: { in: participantIds }, conversationId },
          select: { participantId: true, ...READ_FLOOR_SELECT },
        }),
        provenPersonalHistoryHidingByUser(this.prisma, {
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
          (p.userId ? hidingByUser.value.get(p.userId) : undefined) ?? NO_PERSONAL_HIDING
        )
      );

      const measured = await measureUnreadCounts(this.prisma, conversationId, floors);
      if (hidingByUser.proven) return measured;
      return unreadCountsPartlyProven(
        measured.counts,
        new Set([
          ...measured.unproven,
          ...participants.filter((p) => p.userId).map((p) => p.id),
        ])
      );
    } catch (error) {
      logger.error("[MessageReadStatus] Error batch-computing unread counts", error);
      return unreadCountsUnproven(new Map(participants.map((p) => [p.id, 0])));
    }
  }

  /**
   * La PROJECTION d'affichage de `measureUnreadCountsForParticipants` (#20825).
   * Une ligne, au site unique — et jamais pour un émetteur de
   * `conversation:unread-updated`.
   */
  async getUnreadCountsForParticipants(
    participants: ReadonlyArray<{ id: string; userId?: string | null; joinedAt: Date | null }>,
    conversationId: string
  ): Promise<Map<string, number>> {
    return new Map((await this.measureUnreadCountsForParticipants(participants, conversationId)).counts);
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
  async measureUnreadCountsForUser(
    userId: string,
    conversationIds: string[]
  ): Promise<MeasuredUnreadCounts> {
    if (conversationIds.length === 0) return unreadCountsMeasured(new Map());
    // Le repli d'AFFICHAGE se compose AVANT le `try`, et c'est ce qui rend le
    // `catch` capable de NOMMER ce qu'il n'a pas prouvé (#20873).
    // `unreadCountsUnproven` dérive `unproven` des clés de la carte qu'on lui
    // remet : sur une carte VIDE il rendait `{ complete: false, unproven: ∅ }`,
    // et l'instantané de reconnexion filtre sur `unproven`, pas sur `complete`
    // (`MeeshySocketIOManager`). Il ne se taisait donc que par l'accident d'une
    // carte sans clés, et la liste REST lisait cette carte comme « zéro
    // partout » — alors que l'axe frère sert, lui, des zéros AUX BONNES CLÉS.
    const unreadCounts = new Map<string, number>();
    conversationIds.forEach((id) => unreadCounts.set(id, 0));
    try {
      // 1. Batch participant lookup for this user across all conversations
      const participantRows = await this.prisma.participant.findMany({
        where: {
          conversationId: { in: conversationIds },
          isActive: true,
          OR: [{ id: userId }, { userId }],
        },
        // #20983 — `bannedAt` est PROJETÉ. C'est la moitié de la garde qu'aucun
        // témoin de VALEUR ne peut voir : un double Prisma rend ce qu'on lui dit
        // quel que soit son `select`, donc le filtre ci-dessous resterait vert
        // en étant MORT en production — la colonne absente valant `undefined`,
        // soit « jamais banni », pour tout le monde. Un témoin de PROJECTION le
        // garde.
        select: { id: true, userId: true, conversationId: true, joinedAt: true, bannedAt: true },
      });

      // AUCUNE ligne de participation pour ce lecteur sur AUCUNE des
      // conversations demandées. Le repli d'affichage reste une carte de zéros ;
      // mais pour l'instantané de RECONNEXION, qui vient de lire ces mêmes
      // participations une requête plus haut, c'est une ANOMALIE — et servir
      // ses zéros effacerait les ponts de TOUTES ses conversations d'un coup,
      // l'incident exact que les cycles 62-63 ont été écrits pour fermer
      // (#20825).
      if (participantRows.length === 0) return unreadCountsUnproven(unreadCounts);

      // #20983 — `PARTICIPATION_VIVANTE` : active ET jamais bannie. Cette
      // lecture n'en portait que la première moitié, et une ligne
      // `isActive: true, bannedAt ≠ null` EXISTE en base (bannir un membre déjà
      // inactif n'écrit que `bannedAt`, et la migration de reprise n'a été
      // exécutée nulle part).
      //
      // **Filtrée en JS, et c'est obligatoire** : sous MongoDB un
      // `bannedAt: null` n'apparie pas les documents où le champ est ABSENT,
      // donc la clause dans le `where` exclurait les lignes historiques — tout
      // le monde. `== null` dit exactement les deux formes de « pas banni »,
      // colonne absente et colonne nulle, et rien d'autre. Même arbitrage que
      // `drainAuthorization`, qui le documente.
      //
      // Le filtre vient APRÈS le refus d'anomalie ci-dessus, et l'ordre porte
      // un sens : « aucune ligne du tout » est un défaut de données que #20825 a
      // instruit, pas un bannissement. Les confondre ferait dire « je n'ai rien
      // prouvé » à deux situations dont une seule est une panne.
      //
      // Une conversation dont le lecteur est banni n'a donc plus de ligne
      // résolue, et tombe dans `unproven` par la boucle qui suit : l'instantané
      // de reconnexion se TAIT pour elle, et la projection d'affichage sert son
      // repli. Les deux consommateurs se comportent correctement, et la posture
      // est la conservatrice — se taire, jamais affirmer un zéro.
      const participants = participantRows.filter((row) => row.bannedAt == null);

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
        this.prisma.conversationReadCursor.findMany({
          where: { participantId: { in: participantIds } },
          select: { participantId: true, ...READ_FLOOR_SELECT },
        }),
        provenPersonalHistoryHidingByConversation(this.prisma, {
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
      //
      // Le verdict est CONJONCTIF : une seule conversation non prouvée rend
      // l'instantané entier non prouvé. C'est volontairement grossier — le
      // grain fin serait un verdict par conversation, et aucun des quatre
      // émetteurs n'en a besoin pour se taire (#20825). Affiner reste possible
      // sans toucher aux appelants : `complete` est un champ, pas une position.
      //
      // Le verdict est PAR CONVERSATION, pas global (#20825, audit
      // adversarial) : cette lecture sert l'instantané de reconnexion, qui
      // porte TOUTES les conversations du lecteur sans borne — 118 mesurées en
      // production. Un verdict global aurait tu les 117 prouvées pour une
      // tombée, au moment exact (déploiement, élection de réplica) où le taux
      // d'échec monte ET où tout le monde se reconnecte.
      const verdicts = await Promise.all(
        Array.from(byConversation.entries()).map(async ([conversationId, group]) => {
          const floors = group.map((p) =>
            unreadFloorFor(
              p,
              cursorMap.get(p.id) ?? null,
              hidingByConversation.value.get(p.conversationId) ?? NO_PERSONAL_HIDING
            )
          );
          const measured = await measureUnreadCounts(this.prisma, conversationId, floors);
          for (const p of group) {
            unreadCounts.set(conversationId, measured.counts.get(p.id) ?? 0);
          }
          return { conversationId, complete: measured.complete };
        })
      );

      // Une conversation DEMANDÉE dont aucune ligne de participation n'a été
      // résolue n'a contribué AUCUN verdict : la carte porte le zéro que le
      // pré-remplissage y a mis, et rien ne l'a compté. Sans cette ligne, le
      // verdict CERTIFIAIT ces zéros — et dans l'instantané un zéro certifié
      // vaut `bridge: null`, donc l'effacement du pont d'une conversation
      // jamais comptée. C'est la classe de mensonge exacte que ce lot ferme,
      // blanchie par le lot lui-même (constat de l'audit adversarial).
      const unproven = new Set<string>(
        verdicts.filter((verdict) => !verdict.complete).map((verdict) => verdict.conversationId)
      );
      for (const conversationId of conversationIds) {
        if (!byConversation.has(conversationId)) unproven.add(conversationId);
      }

      // Le masquage est lu en UNE passe pour toutes les conversations résolues :
      // tombée, elle ne prouve rien d'aucune d'elles. Les comptes, eux, sont
      // SERVIS — calculés sans la coupure, comme avant #20873 — parce que la
      // projection de cette méthode alimente `GET /conversations`, qui jette le
      // verdict et n'a aucun moyen de se taire (#20873).
      if (!hidingByConversation.proven) {
        for (const conversationId of byConversation.keys()) unproven.add(conversationId);
      }

      return unreadCountsPartlyProven(unreadCounts, unproven);
    } catch (error) {
      logger.error("[MessageReadStatus] Error getting unread counts for user", error);
      // La carte VIDE était déjà un silence pour l'instantané de reconnexion
      // (sa boucle n'itère sur rien) — mais c'en était un par accident, et la
      // liste REST, elle, lisait cette carte vide comme « zéro partout ». Le
      // verdict le dit maintenant (#20825), et il NOMME chaque conversation
      // demandée (#20873) : un verdict qui dit « quelque chose est faux » sans
      // dire quoi ne tait rien chez le seul consommateur qui lit `unproven`.
      return unreadCountsUnproven(unreadCounts);
    }
  }

  /**
   * La PROJECTION d'affichage de `measureUnreadCountsForUser` (#20825).
   * Une ligne, au site unique — et jamais pour un émetteur de
   * `conversation:unread-updated`.
   */
  async getUnreadCountsForUser(
    userId: string,
    conversationIds: string[]
  ): Promise<Map<string, number>> {
    return new Map((await this.measureUnreadCountsForUser(userId, conversationIds)).counts);
  }

  /**
   * @deprecated Utiliser getUnreadCountsForUser(userId, conversationIds) — iter-4.
   * Conservé pour la compatibilité des appelants qui passent participantIds.
   */
  async getUnreadCountsForConversations(
    participantIds: string[],
    conversationIds: string[]
  ): Promise<Map<string, number>> {
    // Délègue vers la nouvelle méthode en passant le premier participantId comme userId.
    // En pratique l'appelant dans core.ts résout déjà un userId unique.
    const userId = participantIds[0];
    if (!userId) return new Map();
    return this.getUnreadCountsForUser(userId, conversationIds);
  }

  /**
   * Avance atomiquement `lastDeliveredMessageId`/`lastReadMessageId` sur
   * `ConversationReadCursor`. Un `upsert` ne peut pas porter de condition de
   * garde au-delà de la clé unique — la décision "stale ou non" ne peut donc
   * pas être évaluée sur un snapshot lu avant l'écriture (TOCTOU : deux appels
   * concurrents pour des messages différents liraient tous deux le même
   * curseur "pas encore avancé", et celui qui écrit en dernier gagnerait même
   * si son message est plus ancien). Ici la garde de fraîcheur fait partie du
   * WHERE de l'`updateMany`, évaluée atomiquement par MongoDB au moment de
   * l'écriture — même schéma que la garde `lastMessageAt` de
   * `MessageHandler.handleMessageDelete`. Retourne `true` si le curseur a été
   * créé ou avancé, `false` si l'appel était stale (message déjà dépassé).
   */
  private async _advanceCursor(params: {
    participantId: string;
    conversationId: string;
    messageId: string;
    now: Date;
    idField: "lastDeliveredMessageId" | "lastReadMessageId";
    atField: "lastDeliveredAt" | "lastReadAt";
    resetUnreadCount: boolean;
    // Whether a cursor row was seen on the best-effort read the caller already
    // did (for the freeze-window bound). Existence rarely changes between
    // that read and this write — once created, a cursor row is only ever
    // removed by cleanup jobs — so it's safe to use as a hint for whether a
    // updateMany miss means "stale" vs. "needs create", without an extra query.
    cursorExists: boolean;
  }): Promise<boolean> {
    const { participantId, conversationId, messageId, now, idField, atField, resetUnreadCount, cursorExists } = params;

    const createdAtField = CREATED_AT_FIELD_FOR[idField];

    // Resolve the incoming message's createdAt — the chronological key the guard
    // orders by. Best-effort: if it can't be read (message deleted between send
    // and receipt, or a non-ObjectId test id), buildCursorFreshnessGuard falls
    // back to the historical ObjectId-order guard.
    let messageCreatedAt: Date | null = null;
    if (OBJECT_ID_RE.test(messageId)) {
      try {
        const message = await this.prisma.message.findUnique({
          where: { id: messageId },
          select: { createdAt: true },
        });
        messageCreatedAt = message?.createdAt ?? null;
      } catch {
        messageCreatedAt = null;
      }
    }

    const guardWhere = {
      participantId,
      conversationId,
      ...(buildCursorFreshnessGuard({ idField, createdAtField, messageId, messageCreatedAt }) ?? {}),
    };
    const advanceData = {
      [idField]: messageId,
      [atField]: now,
      // Never overwrite a recorded createdAt with null — write-forward only, so
      // an unresolved incoming createdAt can't erase the guard's ordering key.
      ...(messageCreatedAt ? { [createdAtField]: messageCreatedAt } : {}),
      ...(resetUnreadCount ? { unreadCount: 0 } : {}),
      version: { increment: 1 },
    };

    const advanced = await this.prisma.conversationReadCursor.updateMany({
      where: guardWhere,
      data: advanceData,
    });
    if (advanced.count > 0) return true;
    if (cursorExists) return false; // Genuinely stale: existing row is already at/past this message.

    try {
      await this.prisma.conversationReadCursor.create({
        data: {
          participantId,
          conversationId,
          [idField]: messageId,
          [atField]: now,
          ...(messageCreatedAt ? { [createdAtField]: messageCreatedAt } : {}),
          unreadCount: 0,
          version: 0,
        },
      });
      return true;
    } catch (error: any) {
      // Unique constraint: a concurrent call created the row between our
      // best-effort read and this create — retry the guarded update once.
      if (error?.code === "P2002") {
        const retried = await this.prisma.conversationReadCursor.updateMany({
          where: guardWhere,
          data: advanceData,
        });
        return retried.count > 0;
      }
      throw error;
    }
  }

  /**
   * Marque les messages comme reçus pour un utilisateur connecté
   * Simplifié: Met à jour le curseur `lastDeliveredAt` UNIQUEMENT.
   */
  /**
   * @returns le nombre d'entrées `deliveredAt`/`receivedAt` RÉELLEMENT figées
   *   par cet appel — jamais un décompte de non-lus. #4179 : la porte
   *   `mark-as-received` servait `markedCount` depuis `getUnreadCount`, calculé
   *   AVANT le marquage — « non lu » et « non reçu » sont deux ensembles
   *   distincts (un message peut être livré depuis longtemps et rester non lu),
   *   donc ce nombre pouvait aussi bien sur-compter (rien de nouveau livré,
   *   mais 5 messages restaient non lus) que sous-compter (peu de non-lus,
   *   mais tout le retard de livraison venait d'être rattrapé d'un coup). En
   *   retournant le compte réel de `freezeMessageStatus`, la route n'a plus
   *   qu'à relayer ce que le service a effectivement écrit.
   */
  async markMessagesAsReceived(
    participantId: string,
    conversationId: string,
    latestMessageId?: string,
    options?: MarkReceivedScope
  ): Promise<number> {
    // Hoisted so the catch below can release the dedup key when the write
    // fails — a poisoned key would otherwise swallow every retry within the
    // TTL and silently drop the delivery receipt.
    let dedupKey: string | undefined;
    try {
      // Resolve the effective target message id BEFORE the dedup gate. When the
      // caller omits latestMessageId, the dedup key must reflect the ACTUAL
      // newest message — not the constant "latest" — otherwise two argument-less
      // calls that resolve to DIFFERENT newest messages collide on one key and
      // the second is silently dropped by the TTL gate, stalling the delivery
      // advance for up to the full window even though a newer message arrived.
      let messageId = latestMessageId;
      if (!messageId) {
        const latestMessage = await this.prisma.message.findFirst({
          where: { conversationId, deletedAt: null },
          orderBy: { createdAt: "desc" },
          select: { id: true },
        });

        if (!latestMessage) return 0;
        messageId = latestMessage.id;
      }

      // Keyed by the RESOLVED messageId so a genuinely newer message always
      // produces a distinct key and is never swallowed by the TTL gate — only
      // identical repeats (same message within the TTL) are deduped.
      // #18614 (audit) — la clé porte aussi le PÉRIMÈTRE, et c'est le lot qui
      // l'a rendu nécessaire. Avant lui, deux appels de même `messageId`
      // faisaient le MÊME travail (toujours la fenêtre) : les confondre était
      // sans conséquence. Depuis, le rejeu fige une LISTE et les quatre autres
      // appelants figent une FENÊTRE — deux travaux DIFFÉRENTS sous la même
      // clé.
      //
      // Et la séquence qui les met côte à côte est le chemin NOMINAL de
      // reconnexion : le drain, puis `GET /conversations/:id/messages`, dont le
      // fire-and-forget appelle cette méthode SANS id (`messages-list.ts`). Le
      // service résout alors le même message le plus récent, donc la même clé,
      // à quelques dizaines de millisecondes — et la fenêtre, plus LARGE, était
      // avalée par la liste, plus ÉTROITE, qui l'avait précédée.
      //
      // Un digest, pas la liste : une clé de cache ne porte pas un identifiant
      // par message livré.
      dedupKey = receivedDedupKey({
        participantId,
        conversationId,
        latestMessageId: messageId,
        messageIds: options?.messageIds,
      });
      const dedupNow = Date.now();
      const lastCall = MessageReadStatusService.recentActionCache.get(dedupKey);

      if (
        lastCall &&
        dedupNow - lastCall < MessageReadStatusService.DEDUP_TTL_MS
      ) {
        return 0;
      }

      MessageReadStatusService.recentActionCache.set(dedupKey, dedupNow);
      if (MessageReadStatusService.recentActionCache.size > 100) {
        MessageReadStatusService.cleanupDedupCache();
      }

      const now = new Date();

      // Best-effort: only bounds the freeze window, never fails the cursor
      // advance below (which is now the sole source of truth for staleness).
      //
      // #18731 (le BALAYAGE de contiguïté) puis #19261 (la FENÊTRE du gel) ont
      // chacun remplacé ici l'horloge murale par la POSITION du curseur.
      // `lastDeliveredAt` est posé à `now` par `_advanceCursor` : c'est l'heure
      // à laquelle un accusé a été TRAITÉ, et toute borne posée dessus exclut
      // par construction un trou situé SOUS elle.
      //
      // La descente et la PROJECTION d'où elle se résout vivent désormais
      // ensemble (`messaging/deliveryFloor.ts`), et c'est le lot de la
      // consolidation : la règle était retapée à trois endroits, dont un qui ne
      // chargeait pas la colonne. Le type du paramètre EXIGE les deux colonnes,
      // donc un site qui ne les charge pas ne compile plus.
      let prevDeliveredPosition: Date | null = null;
      let cursorExists = false;
      try {
        const prevCursor = await this.prisma.conversationReadCursor.findUnique({
          where: {
            conversation_participant_cursor: { participantId, conversationId },
          },
          select: DELIVERY_FLOOR_SELECT,
        });
        prevDeliveredPosition = deliveryFloorOf(prevCursor);
        cursorExists = prevCursor != null;
      } catch {
        prevDeliveredPosition = null;
      }

      // ── LE PÉRIMÈTRE EXACT (#18731) ────────────────────────────────────────
      //
      // Quand l'appelant NOMME ce qu'il a remis — le rejeu hors ligne, et la
      // porte `delivered` de `receipts.ts` depuis #20084 (NSE iOS / service
      // worker, destinataire HORS LIGNE) — les deux écritures de cette méthode
      // ne connaissent pas le même ensemble :
      //
      //   • `freezeMessageStatus({ messageIds })` grave l'ensemble EXACT ;
      //   • `_advanceCursor({ messageId })` sautait jusqu'au plus RÉCENT de
      //     l'accusé, SANS regarder si les messages franchis ont été livrés.
      //
      // Le curseur affirmait donc un préfixe qu'il n'avait pas vérifié, et le
      // trou le plus fréquent — un message évincé au plafond de 500 de la file,
      // donc INVISIBLE au drain — est ANTÉRIEUR au dernier livré : aucune
      // BORNE ne peut l'exclure, seule la CONTIGUÏTÉ le peut.
      //
      // L'ordre s'inverse en conséquence, et c'est le cœur du lot : **le gel
      // d'abord**, parce qu'il est l'écriture DURABLE et qu'il est l'autorité
      // que la lecture consulte en premier (`resolveReceivedAt`) ; le curseur
      // ensuite, en index rapide d'un préfixe PROUVÉ. L'ancien ordre faisait
      // dépendre le gel du verdict de fraîcheur du curseur (`if (!advanced)
      // return 0`) : un accusé que la garde écarte ne gravait RIEN, y compris
      // les messages qu'il était le seul à nommer.
      if (options?.messageIds) {
        const frozenCount = await this.freezeMessageStatus({
          participantId,
          conversationId,
          // INERTE aujourd'hui — `freezeMessageStatus` ignore `since` dès
          // qu'une liste d'ids est nommée, la liste ÉTANT la borne, et #19261 a
          // donc classé ce site « sans objet ». Il reçoit quand même la
          // POSITION : une valeur fausse mais inexploitée est un piège armé,
          // pas une économie (règle du cycle 84). Le jour où ce paramètre
          // compterait en mode exact, l'horloge serait de retour sans qu'un
          // témoin tombe.
          since: prevDeliveredPosition,
          at: now,
          field: "deliveredAt",
          messageIds: options.messageIds,
        });

        const target = await this._computeExactDeliveredCursorTarget({
          participantId,
          conversationId,
          since: prevDeliveredPosition,
        });

        // Pas de cible ⇒ le curseur reste en place. C'est le verdict JUSTE du
        // scénario de l'issue (le trou est en tête de fenêtre) : un curseur
        // qui n'avance pas sert une réponse plus PAUVRE, jamais une réponse
        // FAUSSE, et les entrées figées portent l'exactitude au-delà du trou.
        // Il est monotone, donc rien de ce qu'il affirmait déjà n'est retiré.
        if (target) {
          await this._advanceCursor({
            participantId,
            conversationId,
            messageId: target,
            now,
            idField: "lastDeliveredMessageId",
            atField: "lastDeliveredAt",
            resetUnreadCount: false,
            cursorExists,
          });
        }

        logger.info(
          `[MessageReadStatus] Participant ${participantId} received update in conversation ${conversationId}`
        );
        return frozenCount;
      }

      // Out-of-order delivery receipt (e.g. two devices/retries racing): the
      // guard is evaluated atomically inside the write, never on a snapshot
      // read earlier — see _advanceCursor. Never rolls the cursor back to an
      // older message than what's already recorded.
      const advanced = await this._advanceCursor({
        participantId,
        conversationId,
        messageId,
        now,
        idField: "lastDeliveredMessageId",
        atField: "lastDeliveredAt",
        resetUnreadCount: false,
        cursorExists,
      });
      if (!advanced) {
        logger.info(
          `[MessageReadStatus] Ignoring stale received receipt for participant ${participantId} in conversation ${conversationId}`
        );
        return 0;
      }

      // Précision absolue : fige `deliveredAt`/`receivedAt` par message
      // nouvellement livré (write-once), pour persister la date de réception
      // de CHAQUE message au lieu de la dériver du curseur mobile. Le compte
      // RENVOYÉ par `freezeMessageStatus` — pas seulement attendu — est ce que
      // cette méthode rend à son tour : c'est la seule vraie mesure de ce qui a
      // été figé, là où `getUnreadCount` mesurait autre chose.
      //
      // #18614 — le PÉRIMÈTRE du gel. Ici, `freezeMessageStatus` résout une
      // PLAGE (`createdAt > since`), c'est-à-dire TOUT message non supprimé de
      // la conversation créé depuis le curseur précédent. C'est la sémantique
      // juste des appelants qui disent « tout ce qui précède est arrivé » — un
      // lecteur EN LIGNE, dans le fil — c'est-à-dire la porte `received` de
      // `receipts.ts`, `messages-list.ts` et `autoDeliverToOnlineRecipients`.
      // Le périmètre EXACT est rendu plus haut, où l'ordre gel-puis-curseur lui
      // est propre.
      //
      // ⚠️ Cette note disait « ce bloc ne sert plus qu'eux depuis #18731 ».
      // C'était FAUX jusqu'à #20084 : la porte `delivered` y tombait, parce
      // qu'elle passait sa liste exacte en `latestMessageId` au lieu
      // d'`options.messageIds`. Une affirmation de la forme « ce bloc ne sert
      // plus que X » se vérifie contre les APPELANTS, jamais contre l'intention
      // du lot qui l'a écrite.
      //
      // `undefined` vaut « je n'ai pas calculé » et garde la fenêtre ; une
      // liste VIDE vaut « j'ai livré, et rien ». La distinction est celle de
      // `bridgeComputed` / `bridgeNotComputed`, un étage plus bas : ne jamais
      // laisser une IGNORANCE et une AFFIRMATION s'écrire pareil — c'est elle
      // qui discrimine les deux blocs, et elle est portée par `if
      // (options?.messageIds)`, jamais par une longueur.
      const frozenCount = await this.freezeMessageStatus({
        participantId,
        conversationId,
        // #19261 — la POSITION, pas l'horloge. La plage se compare à
        // `createdAt` ; `lastDeliveredAt` est l'heure à laquelle un accusé a
        // été TRAITÉ. L'invariant tient en mode fenêtre pur (la borne haute
        // d'un ack devient la borne basse du suivant) et se ROMPT après un
        // préfixe PARTIEL du périmètre exact, qui fige un sous-ensemble en
        // poussant quand même l'horloge : la plage suivante partait alors
        // APRÈS le trou et ne le gravait jamais. S'ancrer sur la position
        // élargit la fenêtre, donc ne peut que graver PLUS — et le gel est
        // write-once, donc ré-ouvrir un intervalle déjà gravé n'écrit rien.
        since: prevDeliveredPosition,
        at: now,
        field: "deliveredAt",
      });

      logger.info(
        `[MessageReadStatus] Participant ${participantId} received update in conversation ${conversationId}`
      );

      return frozenCount;
    } catch (error) {
      // Release the dedup key so a retry within the TTL is not swallowed by the
      // gate — the failed attempt recorded nothing, so the receipt must still
      // be markable. Deleting an already-cleared / never-set key is a no-op.
      if (dedupKey) {
        MessageReadStatusService.recentActionCache.delete(dedupKey);
      }
      logger.error(
        "[MessageReadStatus] Error marking messages as received:",
        error
      );
      throw error;
    }
  }

  /**
   * Marque les messages comme lus pour un utilisateur
   * Simplifié: Met à jour `lastReadAt` dans `ConversationReadCursor`.
   */
  /**
   * @param options.messageIds Identifiants des messages RÉELLEMENT affichés,
   *   rapportés par le client. Quand ils sont fournis, le gel `readAt` est borné
   *   à ces messages. En leur absence — binaires clients déjà distribués, qui
   *   postent un corps vide — on retombe sur la fenêtre temporelle historique,
   *   qui sur-déclare.
   * @see docs/superpowers/specs/2026-07-24-read-exactness-design.md
   */
  async markMessagesAsRead(
    participantId: string,
    conversationId: string,
    latestMessageId?: string,
    options?: {
      readonly messageIds?: readonly string[];
      /**
       * Version linguistique affichée pendant que ces messages défilaient sous
       * les yeux du lecteur — la résolution de la conversation. Une bascule sur
       * une bulle précise passe par {@link recordMessageLanguageView}.
       */
      readonly language?: string | null;
      /** Exceptions par message — cf. `freezeMessageStatus`. */
      readonly messageLanguages?: Readonly<Record<string, string>>;
      /**
       * Message le plus récent, ATTEINT par le lecteur. Fait sauter le curseur
       * de non-lus jusque-là — donc vide le badge — sans figer un seul `readAt`
       * de plus. Cf. `MarkReadBodySchema.caughtUpToMessageId`.
       */
      readonly caughtUpToMessageId?: string;
    }
  ): Promise<number> {
    // Hoisted so the catch below can release the dedup key when the write
    // fails — a poisoned key would otherwise swallow every retry within the
    // TTL and silently drop the read receipt.
    let dedupKey: string | undefined;
    const exactMessageIds = options?.messageIds;
    // La cascade « conversation lue → notifications lues » est INDÉPENDANTE de
    // l'avancement du curseur : elle part avant tous les early-returns
    // (conversation vide, dédup, receipt périmé). Sinon une réaction/mention
    // arrivée sur un message déjà lu laisse sa notification non lue à vie — le
    // curseur ne bougeant plus, l'ancien emplacement (fin de méthode) n'était
    // plus jamais atteint.
    this.syncConversationNotifications(participantId, conversationId);
    try {
      // Resolve the effective target message id BEFORE the dedup gate. When the
      // caller omits latestMessageId, the dedup key must reflect the ACTUAL
      // newest message — not the constant "latest" — otherwise two argument-less
      // calls that resolve to DIFFERENT newest messages collide on one key and
      // the second is silently dropped by the TTL gate, so the read cursor never
      // advances to the newer message until the window expires.
      let messageId = latestMessageId;
      if (!messageId) {
        const latestMessage = await this.prisma.message.findFirst({
          where: { conversationId, deletedAt: null },
          orderBy: { createdAt: "desc" },
          select: { id: true },
        });
        if (!latestMessage) return 0;
        messageId = latestMessage.id;
      }

      // La garde de déduplication est indexée sur le message le plus RÉCENT de
      // la conversation. En mode exact, deux lots successifs de messages
      // affichés partagent ce même message : la clé serait identique et le
      // second lot silencieusement avalé, donc perdu. La garde est neutralisée
      // dans ce mode — les écritures y sont write-once, donc déjà idempotentes,
      // et elle n'y protégeait que d'un travail redondant marginal.
      if (!exactMessageIds) {
        dedupKey = readDedupKey({
          participantId,
          conversationId,
          latestMessageId: messageId,
          caughtUpToMessageId: options?.caughtUpToMessageId,
        });
        const dedupNow = Date.now();
        const lastCall = MessageReadStatusService.recentActionCache.get(dedupKey);

        if (
          lastCall &&
          dedupNow - lastCall < MessageReadStatusService.DEDUP_TTL_MS
        ) {
          return 0;
        }
        MessageReadStatusService.recentActionCache.set(dedupKey, dedupNow);
      }

      const now = new Date();

      // Lecture best-effort du front précédent : sert uniquement à borner la
      // fenêtre du gel. Une erreur ici ne doit pas faire échouer le marquage
      // (on retombe sur `null` = gel depuis l'origine, lui-même résilient).
      // #19299 — la POSITION du curseur de LECTURE, et ELLE SEULE : les trois
      // consommateurs de cette borne comparent leur plage à `createdAt`.
      // `lastReadAt` est posé à `now` par `_advanceCursor` même quand le
      // curseur n'a franchi qu'un préfixe, si bien qu'une borne posée dessus
      // exclut par construction tout trou situé SOUS elle — exactement le
      // défaut que #18731 et #19261 ont retiré de la chaîne de LIVRAISON, et
      // que la chaîne de LECTURE portait encore en double.
      //
      // L'arbitrage est instruit CHEZ la loi (`messaging/readFloor.ts`), parce
      // qu'il ne se transpose pas de la livraison : « élargir est sûr » y vaut
      // du gel write-once, et pour la lecture le dépôt écrit l'inverse du
      // confort (`MarkReadBodySchema.caughtUpToMessageId`, la borne `until` de
      // #16744). Les trois consommateurs répondent par trois raisons
      // DIFFÉRENTES, et c'est ce qu'une transposition aurait manqué.
      let prevReadPosition: Date | null = null;
      // #19261 — la POSITION du curseur de livraison, et ELLE SEULE : la plage
      // du gel se compare à `createdAt`. L'horloge n'est pas seulement
      // interdite ici, elle n'est pas DISPONIBLE.
      //
      // Et c'est le site qui a motivé la consolidation : son `select` ne
      // demandait PAS `lastDeliveredMessageCreatedAt` avant #19261, si bien
      // qu'y changer la variable passée aurait été un no-op MUET. La projection
      // voyage désormais AVEC la descente, et le compilateur la tient.
      let prevDeliveredPosition: Date | null = null;
      let cursorExists = false;
      try {
        const prevCursor = await this.prisma.conversationReadCursor.findUnique({
          where: {
            conversation_participant_cursor: { participantId, conversationId },
          },
          select: { ...READ_FLOOR_SELECT, ...DELIVERY_FLOOR_SELECT },
        });
        prevReadPosition = readFloorOf(prevCursor);
        prevDeliveredPosition = deliveryFloorOf(prevCursor);
        cursorExists = prevCursor != null;
      } catch {
        prevReadPosition = null;
        prevDeliveredPosition = null;
      }

      // Out-of-order read receipt (e.g. a second, staler device catching up
      // after a fresher one already advanced the cursor): the guard is
      // evaluated atomically inside the write, never on a snapshot read
      // earlier — see _advanceCursor. Never rolls the read cursor back to an
      // older message — that would resurrect already-read messages as unread.
      // #16744 — la frontière de RATTRAPAGE se résout UNE fois, pour les deux
      // modes. Elle alimentait le seul mode exact ; le mode hérité ne la lisait
      // pas du tout, alors que c'est la SEULE forme que le web envoie sur son
      // chemin de lecture nominal (`pushReadReceipt`, corps
      // `{ type: 'read', caughtUpToMessageId }`, sans aucun `messageIds`).
      //
      // `createdAt` voyage avec, parce que la borne du gel est une position
      // CHRONOLOGIQUE et non l'horloge murale : sans elle un accusé rejoué
      // (file hors ligne) gravait `readAt` sur tout ce qui s'était dit depuis.
      // La garde d'appartenance de #4179 reste la même, et sert les deux modes.
      const caughtUpRequested = options?.caughtUpToMessageId !== undefined;
      const caughtUpMessage = caughtUpRequested
        ? await this.prisma.message.findUnique({
            where: { id: options!.caughtUpToMessageId },
            select: { conversationId: true, createdAt: true },
          })
        : null;
      const caughtUpBelongs = caughtUpMessage?.conversationId === conversationId;
      const caughtUpId = caughtUpBelongs ? options!.caughtUpToMessageId : undefined;
      const caughtUpAt = caughtUpBelongs ? (caughtUpMessage?.createdAt ?? null) : null;

      let frozenCount = 0;
      if (exactMessageIds) {
        // MODE EXACT — l'ordre est inversé par rapport au mode hérité : on fige
        // d'abord, car un message affiché EST lu, que le curseur puisse avancer
        // ou non. Le curseur ne s'aligne qu'ensuite, sur ce qui est réellement lu.
        frozenCount = await this.freezeMessageStatus({
          participantId,
          conversationId,
          // INERTE aujourd'hui — `freezeMessageStatus` ignore `since` dès qu'une
          // liste d'ids est nommée, la liste ÉTANT la borne. Il reçoit quand
          // même la POSITION : une valeur fausse mais inexploitée est un piège
          // armé, pas une économie (règle du cycle 84). Même traitement qu'au
          // site EXACT de livraison, et pour la même raison.
          since: prevReadPosition,
          at: now,
          field: "readAt",
          messageIds: exactMessageIds,
          language: options?.language,
          messageLanguages: options?.messageLanguages,
        });

        const cursorTarget = await this._computeExactReadCursorTarget({
          participantId,
          conversationId,
          // #19299 — ancré sur la POSITION. Ancré sur l'horloge, le balayage
          // partait AU-DESSUS du trou : il ne voyait jamais un message
          // ANTÉRIEUR laissé non lu, le comptait donc comme « rien à
          // franchir », et laissait le curseur avancer par-dessus. La
          // contiguïté est la seule propriété capable de voir un trou
          // antérieur, et l'horloge la calculait sur une fenêtre qui exclut le
          // trou par construction. Descendre l'ancre est strictement
          // CONSERVATEUR : plus de candidats, et un trou BLOQUE l'avance.
          since: prevReadPosition,
        });

        // `null` = le message suivant immédiatement le curseur n'a pas été vu.
        // Le curseur ne bouge pas : sauter au bas d'une conversation ne doit
        // pas figer un `readAt` sur ce qui a été survolé.
        if (cursorTarget) {
          await this._advanceCursor({
            participantId,
            conversationId,
            messageId: cursorTarget,
            now,
            cursorExists,
            idField: "lastReadMessageId",
            atField: "lastReadAt",
            resetUnreadCount: false,
          });
        }

        // Rattrapage : le lecteur a ATTEINT le dernier message. Le curseur
        // saute jusque-là et le badge tombe, sans qu'aucun `readAt`
        // supplémentaire n'ait été figé au-dessus — les accusés de lecture
        // restent le reflet exact de ce qui a été affiché. Après l'avance par
        // préfixe contigu, jamais avant : la garde de fraîcheur de
        // `_advanceCursor` ignorerait alors la seconde comme périmée.
        //
        // #4179 — anti-spoof généralisé. `freezeMessageStatus` borne déjà
        // `messageIds` à `conversationId` (et exclut l'expéditeur) directement
        // dans sa clause Prisma ; `caughtUpToMessageId` échappait seule à cette
        // règle, alors qu'elle alimente `_advanceCursor` SANS AUCUNE vérification
        // d'appartenance. Un id forgé pointant vers une AUTRE conversation y
        // était accepté tel quel : `_advanceCursor` résout le `createdAt` du
        // message par son seul id (aucun filtre `conversationId` sur ce
        // `findUnique`), donc le curseur de CETTE conversation aurait figé sa
        // position sur l'horloge d'un message qu'elle n'a jamais contenu — avec
        // `resetUnreadCount: true`, un badge remis à zéro sur la foi d'une date
        // arbitraire. Le coût n'est pas une fuite de contenu (l'appelant doit
        // déjà connaître l'id) mais une corruption du PROPRE curseur du
        // lecteur ; la garde ne coûte qu'une lecture, et seulement quand ce
        // champ optionnel est fourni.
        //
        // Le `if` ci-dessous manquait, et la phrase précédente le décrivait
        // pourtant : la lecture partait sur CHAQUE appel portant `messageIds`,
        // avec `id: undefined`, que Prisma refuse. `POST …/receipts
        // {"type":"read"}` — la porte unique de #4349 — rendait donc 500 dans
        // son cas nominal, et `POST …/mark-as-read` avec lui. Mesuré sur
        // staging le 2026-08-31 ; aucun témoin ne pouvait le voir, le double
        // de `message.findUnique` répondant quel que soit son `where`.
        if (caughtUpId) {
          await this._advanceCursor({
            participantId,
            conversationId,
            messageId: caughtUpId,
            now,
            cursorExists: cursorExists || cursorTarget != null,
            idField: "lastReadMessageId",
            atField: "lastReadAt",
            resetUnreadCount: true,
          });
        }
      } else {
        // #16744 — fail-CLOSED. Une frontière rapportée qui n'appartient PAS à
        // cette conversation ne gouverne rien, et elle ne doit pas non plus
        // faire retomber la lecture sur la forme héritée : celle-ci fait sauter
        // le curseur au DERNIER message en base, c'est-à-dire exactement le
        // dommage. Rien n'est acquitté. (Le mode exact, lui, garde son gel et
        // son avance par préfixe — il a un ensemble affiché à honorer.)
        if (caughtUpRequested && !caughtUpBelongs) {
          logger.info(
            `[MessageReadStatus] Ignoring catch-up receipt for a message outside conversation ${conversationId} (participant ${participantId})`
          );
          return 0;
        }

        // Le curseur se pose sur la frontière RAPPORTÉE, jamais sur le dernier
        // message en base. Les deux diffèrent dès qu'un message arrive entre le
        // calcul de la frontière et la requête — et de tout un arriéré quand
        // l'accusé est rejoué depuis la file hors ligne du web.
        const advanced = await this._advanceCursor({
          participantId,
          conversationId,
          messageId: caughtUpId ?? messageId,
          now,
          cursorExists,
          idField: "lastReadMessageId",
          atField: "lastReadAt",
          resetUnreadCount: true,
        });
        if (!advanced) {
          logger.info(
            `[MessageReadStatus] Ignoring stale read receipt for participant ${participantId} in conversation ${conversationId}`
          );
          return 0;
        }

        // Précision absolue : fige un `MessageStatusEntry.readAt` par message
        // nouvellement franchi (write-once). Sans cela, le statut "lu" de chaque
        // message suivrait le curseur mobile `lastReadAt`, qui ré-avance à
        // `now` à chaque ouverture — collapsant tous les anciens messages à la
        // même date. Le curseur reste l'index rapide ; la date par message est
        // gelée à la première lecture.
        frozenCount = await this.freezeMessageStatus({
          participantId,
          conversationId,
          // #19299 — la POSITION. Descendre le plancher de l'horloge à la
          // position n'AJOUTE aucune affirmation : le compte de non-lus dérive
          // du curseur par `createdAt > lastReadAt`, donc tout message vivant
          // dans `(position, horloge]` était DÉJÀ compté lu par le badge. Le
          // gel ne fait que rendre la vérité DURABLE par message conforme à ce
          // que l'index affirmait déjà — et la borne HAUTE (`until`) ne bouge
          // pas, si bien que rien au-dessus de la frontière RAPPORTÉE n'est
          // jamais gravé.
          since: prevReadPosition,
          at: now,
          field: "readAt",
          // Bornée sur la POSITION de la frontière rapportée. Le contrat
          // l'exige — « sans élargir d'un seul message l'ensemble déclaré LU »
          // (`MarkReadBodySchema.caughtUpToMessageId`) — et le gel est
          // write-once : un message gravé lu à tort l'est pour toujours.
          // `null` quand rien n'est rapporté : la fenêtre monte alors jusqu'à
          // `now`, forme héritée intacte de « marquer la conversation lue ».
          until: caughtUpAt,
          language: options?.language,
          messageLanguages: options?.messageLanguages,
        });
      }

      // « Lu » implique « remis », et la cascade se borne à la frontière de la
      // lecture qu'elle suit (#20105). La règle, ses trois coûts et la raison
      // pour laquelle la borne est une VALEUR transmise plutôt qu'une règle
      // retapée vivent chez elle : `messaging/readDeliveryCascade.ts`.
      await cascadeReadToDelivered(
        {
          freeze: (params) => this.freezeMessageStatus(params),
          advanceDeliveryCursor: (deliveredMessageId) =>
            this._advanceCursor({
              participantId,
              conversationId,
              messageId: deliveredMessageId,
              now,
              // Le vrai `cursorExists`, jamais un `true` codé en dur : quand
              // l'avance de lecture n'a rien créé, `true` ferait lire le miss de
              // l'`updateMany` comme « déjà en avance », donc sans création — le
              // curseur de livraison resterait inexistant, le gel sauté, et
              // l'état impossible « lu > livré » en place. La course concurrente
              // reste couverte par le catch P2002 d'`_advanceCursor`.
              cursorExists,
              idField: "lastDeliveredMessageId",
              atField: "lastDeliveredAt",
              resetUnreadCount: false,
            }),
          provenDeliveredPrefix: (since) =>
            this._computeExactDeliveredCursorTarget({
              participantId,
              conversationId,
              since,
            }),
        },
        {
          participantId,
          conversationId,
          since: prevDeliveredPosition,
          at: now,
          // La frontière vient de la moitié LECTURE, telle qu'elle l'a résolue —
          // `exactMessageIds` est la liste que son gel a honorée, `caughtUpAt`
          // la borne haute du sien, et `caughtUpId ?? messageId` le message sur
          // lequel son curseur s'est posé. Aucune des trois n'est recalculée
          // ici : c'est tout l'objet du lot.
          frontier: exactMessageIds
            ? { kind: "exact", messageIds: exactMessageIds }
            : { kind: "window", until: caughtUpAt, cursorTo: caughtUpId ?? messageId },
        }
      );

      logger.info(
        `[MessageReadStatus] Participant ${participantId} marked conversation ${conversationId} as read`
      );

      return frozenCount;
    } catch (error) {
      // Release the dedup key so a retry within the TTL is not swallowed by the
      // gate — the failed attempt recorded nothing, so the receipt must still
      // be markable. Deleting an already-cleared / never-set key is a no-op.
      if (dedupKey) {
        MessageReadStatusService.recentActionCache.delete(dedupKey);
      }
      logger.error(
        "[MessageReadStatus] Error marking messages as read:",
        error
      );
      throw error;
    }
  }

  /**
   * Cascade « conversation lue → notifications de la conversation lues ».
   *
   * Fire-and-forget avec sa propre clé de dédup (même TTL que les receipts) :
   * les flushs rapprochés du client (IntersectionObserver web ~1/s) ne
   * déclenchent qu'un update Mongo par fenêtre, tout en restant indépendants
   * des gardes du curseur de lecture. Utilise le NotificationService PARTAGÉ
   * (câblé `io`) quand il est enregistré, pour que `notification:counts`
   * atteigne réellement les clients — le repli local reste correct pour les
   * écritures DB.
   */
  private syncConversationNotifications(
    participantId: string,
    conversationId: string
  ): void {
    const dedupKey = `${participantId}:${conversationId}:notif-sync`;
    const now = Date.now();
    const lastCall = MessageReadStatusService.recentActionCache.get(dedupKey);
    if (lastCall && now - lastCall < MessageReadStatusService.DEDUP_TTL_MS) {
      return;
    }
    MessageReadStatusService.recentActionCache.set(dedupKey, now);

    void (async () => {
      try {
        const participant = await this.prisma.participant.findUnique({
          where: { id: participantId },
          select: { userId: true },
        });
        if (!participant?.userId) return;

        const { getSharedNotificationService } = await import(
          "./notifications/notification-service-registry"
        );
        let notificationService = getSharedNotificationService();
        if (!notificationService) {
          const { NotificationService } = await import(
            "./notifications/NotificationService"
          );
          notificationService = new NotificationService(this.prisma);
        }
        await notificationService.markConversationNotificationsAsRead(
          participant.userId,
          conversationId
        );
      } catch (notifError) {
        // Best-effort : libérer la clé pour qu'un rappel dans le TTL retente.
        MessageReadStatusService.recentActionCache.delete(dedupKey);
        logger.warn(
          "[MessageReadStatus] Error syncing notifications:",
          notifError
        );
      }
    })().catch((error: unknown) =>
      // La garde du SITE, disjointe de celle du corps (leçon 230). Le `catch`
      // ci-dessus décrit ce que l'IIFE sait rattraper ; celui-ci décrit ce
      // qu'elle ne sait PAS — un rejet du `catch` lui-même, ou de la seule
      // instruction qui le précède. Une promesse détachée n'a pas d'appelant
      // pour porter son rejet, et Node 22 y répond en arrêtant le process.
      logger.warn("[MessageReadStatus] notification sync rejected", { error })
    );
  }

  /**
   * Participants dont le propriétaire a désactivé ses accusés de lecture.
   *
   * Ils sortent du **numérateur et du dénominateur** des statuts exposés aux
   * autres. Les retirer du seul numérateur rendrait le total définitivement
   * inatteignable, ce qui trahirait leur existence ; garder le compteur en
   * masquant leur nom laisserait déduire trivialement qu'ils ont lu.
   *
   * Une seule requête indexée, sur la clé issue de sa source de vérité plutôt
   * que dupliquée ici. Les participants anonymes et bots n'ont pas de `userId`,
   * donc pas de préférence stockée : ils restent visibles (défaut `true`).
   *
   * Repli **ouvert** en cas d'erreur — tout le monde reste visible. C'est la
   * convention déjà retenue par `PrivacyPreferencesService.fetchFromDatabase`,
   * et échouer fermé masquerait les accusés de TOUS sur un incident transitoire.
   *
   * @see docs/superpowers/specs/2026-07-24-read-exactness-design.md
   */
  /**
   * Ne garde que les participants dont les accusés peuvent être MONTRÉS.
   *
   * Version publique de la règle ci-dessus, pour les appelants qui exposent des
   * accusés NOMINATIFS (horodatage + identité) et non un simple compteur. Elle
   * répond à la question telle qu'un appelant se la pose — « lesquels ai-je le
   * droit de montrer ? » — plutôt que de lui livrer l'ensemble des exclus, dont
   * la seule taille trahirait déjà combien de participants se sont retirés.
   *
   * Sans elle, un appelant hors de ce service n'a d'autre choix que de relire
   * `UserPreference` lui-même — c'est-à-dire de réimplémenter la règle, ce qui
   * l'a déjà fait diverger une fois (cf. `services/gateway/decisions.md`
   * § 2026-08-13).
   */
  async filterReadReceiptVisible<T extends { id: string; userId?: string | null }>(
    participants: ReadonlyArray<T>,
    options: { viewerUserId?: string | null } = {}
  ): Promise<T[]> {
    const optedOut = await nominativeTraceOptOuts(this.prisma, participants, options.viewerUserId, 'read');
    return participants.filter((p) => !optedOut.has(p.id));
  }

  private async _loadReadReceiptOptOuts(
    participants: ReadonlyArray<{ id: string; userId?: string | null }>
  ): Promise<Set<string>> {
    const participantsByUserId = new Map<string, string[]>();
    for (const participant of participants) {
      if (!participant.userId) continue;
      const known = participantsByUserId.get(participant.userId);
      if (known) known.push(participant.id);
      else participantsByUserId.set(participant.userId, [participant.id]);
    }

    if (participantsByUserId.size === 0) return new Set();

    const excluded = new Set<string>();

    try {
      // Même résolveur ET même cache que les cinq autres portes de diffusion :
      // la règle « où la préférence est-elle rangée ? » n'a qu'un seul endroit,
      // et sa mémoire aussi. La lire ici en propre l'avait déjà fait diverger
      // une fois (cf. `decisions.md` § 2026-08-13), puis une seconde fois en
      // silence en n'interrogeant que les lignes clé/valeur héritées que
      // l'application n'écrit plus (§ 2026-08-16) ; la mémoïser ici en propre
      // rendait cette porte SOURDE aux purges d'écriture (§ 2026-08-16 bis).
      const stored = await loadPrivacyPreferencesCached(this.prisma, [
        ...participantsByUserId.keys(),
      ]);

      for (const [userId, participantIds] of participantsByUserId) {
        if (sharesTrace(stored.get(userId), 'read')) continue;
        for (const participantId of participantIds) excluded.add(participantId);
      }
      return excluded;
    } catch (error) {
      logger.error(
        "[MessageReadStatus] _loadReadReceiptOptOuts failed — everyone stays visible:",
        error
      );
      return new Set();
    }
  }

  /**
   * Détermine jusqu'où le curseur de lecture peut avancer sans franchir un
   * message non lu, en repartant de sa position courante.
   *
   * Le compteur de non-lus dérive du curseur (`createdAt > lastReadAt`) : le
   * laisser sauter par-dessus des messages jamais affichés reviendrait à les
   * déclarer lus par ricochet, ce que tout ce lot corrige. On s'arrête donc au
   * premier trou.
   *
   * Résilient : ne jette jamais — à défaut, le curseur reste en place et
   * rattrapera au passage suivant.
   */
  private async _computeExactReadCursorTarget(params: {
    participantId: string;
    conversationId: string;
    since: Date | null;
  }): Promise<string | null> {
    const { participantId, conversationId, since } = params;
    try {
      const candidates = await this.prisma.message.findMany({
        where: {
          conversationId,
          deletedAt: null,
          senderId: { not: participantId },
          ...(since ? { createdAt: { gt: since } } : {}),
        },
        orderBy: { createdAt: "asc" },
        take: EXACT_CURSOR_SCAN_LIMIT,
        select: { id: true },
      });
      if (candidates.length === 0) return null;

      const orderedIds = candidates.map((m) => m.id);
      const readEntries = await this.prisma.messageStatusEntry.findMany({
        where: {
          messageId: { in: orderedIds },
          participantId,
          readAt: { not: null },
        },
        select: { messageId: true },
      });

      return computeContiguousPrefix(
        orderedIds,
        new Set(readEntries.map((e) => e.messageId))
      );
    } catch (error) {
      logger.error(
        `[MessageReadStatus] _computeExactReadCursorTarget failed for participant ${participantId} in conversation ${conversationId}:`,
        error
      );
      return null;
    }
  }

  /**
   * Jusqu'où le curseur de LIVRAISON peut avancer sans franchir un message que
   * personne ne prouve avoir remis (#18731) — la jumelle exacte de
   * `_computeExactReadCursorTarget`, et c'est la symétrie qui manquait.
   *
   * `_advanceCursor` sautait jusqu'au message le plus RÉCENT de l'accusé.
   * Depuis #18614 le GEL, lui, est borné à ce que le drain a réellement émis :
   * les deux écritures du même appel cessaient donc de parler du même
   * ensemble, et c'est le curseur — l'approximation — qui l'emportait sur la
   * lecture d'un message sans entrée figée (`resolveReceivedAt`).
   *
   * **Pourquoi le préfixe, et pas une borne.** Le trou le plus fréquent ne
   * vient d'aucune panne : le `LTRIM` à 500 de `RedisDeliveryQueue` évince les
   * arrivées les plus anciennes AVANT le drain, qui ne les voit jamais. Elles
   * sont donc ANTÉRIEURES au dernier message livré, et aucune borne — horloge,
   * position, bascule — ne les exclut. Seule la contiguïté le fait.
   *
   * **Ce qui PROUVE est l'entrée FIGÉE, jamais la liste rapportée.** Le
   * balayage tourne APRÈS le gel, et interroge ce que la base porte :
   *
   * - une liste déclarée est un sous-ensemble strict du réel (un message remis
   *   par un autre chemin — direct, `GET …/messages` — n'y figure pas, mais
   *   porte son entrée) ;
   * - un gel qui ÉCHOUE est best-effort et rend `0` sans jeter ; faire
   *   confiance à la liste ferait alors avancer le curseur sur une preuve qui
   *   n'a pas été écrite. Ici, il n'avance pas : fail-CLOSED sur l'index,
   *   jamais sur la donnée durable.
   *
   * **Ce que coûte un trou qui ne se referme pas** : la fenêtre repart de la
   * même position à chaque drain, bornée par `EXACT_CURSOR_SCAN_LIMIT`. Un
   * curseur qui n'avance plus sert une réponse plus PAUVRE (les entrées figées
   * répondent seules), jamais une réponse FAUSSE — et le chemin EN LIGNE, qui
   * garde la fenêtre, le fait repartir dès que le lecteur revient dans le fil.
   *
   * Résilient : ne jette jamais. À défaut, le curseur reste en place.
   */
  private async _computeExactDeliveredCursorTarget(params: {
    participantId: string;
    conversationId: string;
    since: Date | null;
  }): Promise<string | null> {
    const { participantId, conversationId, since } = params;
    try {
      const candidates = await this.prisma.message.findMany({
        where: {
          conversationId,
          deletedAt: null,
          // Un participant ne se remet pas ses propres messages à lui-même : les
          // inclure poserait un trou PERMANENT à chaque message qu'il envoie.
          senderId: { not: participantId },
          ...(since ? { createdAt: { gt: since } } : {}),
        },
        orderBy: { createdAt: "asc" },
        take: EXACT_CURSOR_SCAN_LIMIT,
        select: { id: true },
      });
      if (candidates.length === 0) return null;

      const orderedIds = candidates.map((m) => m.id);
      const deliveredEntries = await this.prisma.messageStatusEntry.findMany({
        where: {
          messageId: { in: orderedIds },
          participantId,
          // `{ not: null }` rend `$ne: null`, qui écarte la colonne ABSENTE
          // comme la colonne nulle — exactement ce qu'il faut ici. Une entrée
          // créée par la moitié LECTURE du gel écrit `deliveredAt: null`
          // explicitement ; une entrée héritée peut ne pas porter la colonne
          // du tout. Les deux disent « pas de livraison prouvée ».
          deliveredAt: { not: null },
        },
        select: { messageId: true },
      });

      return computeContiguousPrefix(
        orderedIds,
        new Set(deliveredEntries.map((e) => e.messageId))
      );
    } catch (error) {
      logger.error(
        `[MessageReadStatus] _computeExactDeliveredCursorTarget failed for participant ${participantId} in conversation ${conversationId}:`,
        error
      );
      return null;
    }
  }

  /**
   * Fige (write-once) la date de livraison/lecture par message pour les
   * messages d'une fenêtre temporelle nouvellement franchie par un
   * participant. Chaque champ (`deliveredAt`/`receivedAt` ou `readAt`) n'est
   * écrit qu'une seule fois : une entrée déjà figée n'est jamais réécrite, ce
   * qui garantit la précision historique (le curseur, lui, ré-avance à chaque
   * ouverture). Résilient : ne jette jamais — une erreur ici ne doit pas faire
   * échouer le marquage du curseur.
   */
  /**
   * Le gel per-message vit désormais dans `messaging/freezeMessageStatus.ts`
   * (#7451) — ce service pèse deux fois le plafond de 1 200 lignes, et le lot du
   * décompte éphémère devait précisément ajouter ICI : c'est la première
   * RÉCEPTION d'un message qui démarre le décompte, et cette fonction est le
   * seul point du dépôt qui la connaisse (les cinq chemins de réception
   * convergent tous sur `markMessagesAsReceived`, donc sur elle).
   *
   * Ce relais garde les deux appelants internes inchangés.
   */
  private async freezeMessageStatus(params: FreezeMessageStatusParams): Promise<number> {
    return freezeMessageStatus(this.prisma, params);
  }

  /**
   * Récupère le statut de lecture d'un message spécifique via les curseurs
   */
  async getMessageReadStatus(
    messageId: string,
    conversationId: string,
    options: { readonly viewerUserId?: string | null } = {}
  ): Promise<{
    messageId: string;
    totalMembers: number;
    receivedCount: number;
    readCount: number;
    notSeenCount: number;
    receivedBy: Array<{ participantId: string; displayName: string; avatarURL: string | null; receivedAt: Date }>;
    readBy: Array<{
      participantId: string;
      displayName: string;
      avatarURL: string | null;
      readAt: Date;
      viewedLanguages: string[];
    }>;
    notSeenBy: Array<{ participantId: string; displayName: string; avatarURL: string | null }>;
    attachmentConsumption: Array<{
      attachmentId: string;
      participants: Array<{
        participantId: string;
        displayName: string;
        avatarURL: string | null;
        lastPlayPositionMs: number | null;
        listenedComplete: boolean;
        lastWatchPositionMs: number | null;
        watchedComplete: boolean;
        listenCoverage: Array<{ startMs: number; endMs: number }>;
        watchCoverage: Array<{ startMs: number; endMs: number }>;
        listenStretchCount: number;
        watchStretchCount: number;
        viewCount: number;
        viewedLanguages: string[];
      }>;
      languageBreakdown: Array<{ language: string; count: number }>;
    }>;
    /** Répartition des LECTEURS du message par version linguistique consultée. */
    languageBreakdown: Array<{ language: string; count: number }>;
  }> {
    try {
      const message = await this.prisma.message.findUnique({
        where: { id: messageId },
        select: { createdAt: true, senderId: true },
      });

      if (!message) throw new Error(`Message ${messageId} not found`);

      const allParticipants = await this.prisma.participant.findMany({
        where: { conversationId, isActive: true },
        select: {
          id: true,
          userId: true,
          displayName: true,
          avatar: true,
          user: { select: { avatar: true } },
        },
      });

      // Filtré EN AMONT : les opt-out disparaissent ainsi du dénominateur
      // (`totalMembers`) comme du numérateur, sans traitement séparé. Mode
      // fantôme (#25120) : même loi que la jumelle `getMessageStatusDetails`,
      // RÉCIPROQUE (un lecteur qui tait sa lecture ne voit que sa ligne, donc
      // `notSeenBy` ne révèle rien par complément) et FERMÉE sur l'échec.
      const [readOptOuts, mediaOptOuts] = await Promise.all([
        nominativeTraceOptOuts(this.prisma, allParticipants, options.viewerUserId, 'read'),
        nominativeTraceOptOuts(this.prisma, allParticipants, options.viewerUserId, 'mediaConsumption'),
      ]);
      const participants = allParticipants.filter((p) => !readOptOuts.has(p.id));
      const mediaParticipantById = new Map(
        allParticipants.filter((p) => !mediaOptOuts.has(p.id)).map((p) => [p.id, p])
      );

      // Denominator = active recipients EXCLUDING the sender, by IDENTITY. A
      // blind `participants.length - 1` drops an active recipient when the
      // sender has LEFT the conversation (absent from `participants`), lighting
      // up "received/read by all" one recipient too early. Mirrors
      // `computeRecipientCount` (messages route) and `getLatestMessageSummary`.
      const totalMembers = participants.filter(p => p.id !== message.senderId).length;

      // NOTE: `include: { participant }` is intentionally avoided here.
      // Prisma + MongoDB does not enforce referential integrity on relation
      // fields, so a `ConversationReadCursor` can outlive its `Participant`
      // (e.g. participant deleted / banned / data migration). When that
      // happens, `include` lifts the JOIN to strict mode and Prisma raises
      // `PrismaClientUnknownRequestError: Inconsistent query result: Field
      // participant is required to return data, got null instead`, which
      // crashes the entire endpoint. We therefore read the cursors raw and
      // join the participants we already loaded above in JS.
      const cursors = await this.prisma.conversationReadCursor.findMany({
        where: {
          conversationId,
          participantId: { not: message.senderId },
        },
        select: {
          participantId: true,
          lastDeliveredAt: true,
          lastReadAt: true,
        },
      });

      const participantById = new Map(
        participants.map(p => [p.id, p])
      );

      // Précision absolue : les dates FIGÉES par message (write-once) priment
      // sur la dérivation curseur — exactement comme `getMessageStatusDetails`.
      // Le curseur `lastDeliveredAt`/`lastReadAt` ré-avance à chaque ouverture
      // de conversation : l'utiliser ici afficherait la DERNIÈRE visite du
      // participant, pas le moment où il a réellement reçu / lu CE message
      // (incohérence de gestion de statut). Le fallback curseur ne sert que
      // pour les messages franchis AVANT l'introduction du gel (legacy).
      const frozenEntries = await this.prisma.messageStatusEntry.findMany({
        where: { messageId },
        select: {
          participantId: true,
          deliveredAt: true,
          receivedAt: true,
          readAt: true,
          viewedLanguages: true,
        },
      });
      const frozenByParticipant = new Map(
        frozenEntries.map(e => [e.participantId, e])
      );

      const receivedBy: Array<{
        participantId: string;
        displayName: string;
        avatarURL: string | null;
        receivedAt: Date;
      }> = [];
      const readBy: Array<{
        participantId: string;
        displayName: string;
        avatarURL: string | null;
        readAt: Date;
        /**
         * Versions linguistiques dans lesquelles ce lecteur a consulté le
         * message. Vide pour une lecture antérieure à la mesure, ou pour un
         * client qui ne rapporte pas encore sa langue.
         */
        viewedLanguages: string[];
      }> = [];

      const cursorByParticipant = new Map(cursors.map(c => [c.participantId, c]));

      // Énumère l'UNION des participants ayant un curseur ET de ceux ayant une
      // entrée figée (`MessageStatusEntry`) pour CE message. `cleanupObsoleteCursors`
      // peut supprimer un curseur (son `lastReadMessageId` pointe vers un message
      // effacé) alors que le reçu figé write-once de CE message-ci survit : énumérer
      // par les seuls curseurs ferait disparaître silencieusement ce reçu. Le sender
      // est exclu (les curseurs le filtrent déjà ; le gel ne crée jamais d'entrée
      // pour l'auteur de son propre message).
      const evaluatedParticipantIds = new Set<string>();
      for (const c of cursors) evaluatedParticipantIds.add(c.participantId);
      for (const e of frozenEntries) {
        if (e.participantId !== message.senderId) evaluatedParticipantIds.add(e.participantId);
      }

      for (const participantId of evaluatedParticipantIds) {
        const participant = participantById.get(participantId);
        if (!participant) continue; // orphan/inactive — participant deleted/banned/inactive

        const avatarURL = resolveParticipantAvatar(participant);

        const cursor = cursorByParticipant.get(participantId);
        const cursorDelivered = resolveCursorDeliveredAt({
          cursorLastDeliveredAt: cursor?.lastDeliveredAt ?? null,
          messageCreatedAt: message.createdAt,
          cutover: getExactReadTrackingCutover(),
        });
        const frozen = frozenByParticipant.get(participantId);
        const readAt = resolveReadAt({
          frozenReadAt: frozen?.readAt ?? null,
          cursorLastReadAt: cursor?.lastReadAt ?? null,
          messageCreatedAt: message.createdAt,
          cutover: getExactReadTrackingCutover(),
        });
        // « On ne lit pas ce qu'on n'a pas reçu » — la lecture est le
        // DERNIER repli de la réception. Sans elle, un participant qui
        // marque lu sans accusé de livraison comptait comme lecteur sans
        // compter comme destinataire : `Distribué 0` en face de `Lu 2`.
        const receivedAt = resolveReceivedAt({
          frozenReceivedAt: frozen?.receivedAt ?? null,
          frozenDeliveredAt: frozen?.deliveredAt ?? null,
          cursorDeliveredAt: cursorDelivered,
          readAt,
        });

        if (receivedAt) {
          receivedBy.push({
            participantId,
            displayName: participant.displayName,
            avatarURL,
            receivedAt,
          });
        }

        if (readAt) {
          readBy.push({
            participantId,
            displayName: participant.displayName,
            avatarURL,
            readAt,
            viewedLanguages: frozen?.viewedLanguages ?? [],
          });
        }
      }

      // Per-attachment, per-participant media consumption (audio/video positions).
      // Mirrors the read-receipt detail above: surfaces how far EACH
      // participant — author included (user 2026-08-18 : « remonter les
      // lectures de l'audio même si c'est l'auteur qui le lit ») — listened
      // to an audio / watched a video on this message. Read straight from
      // AttachmentStatusEntry (per-user rows the gateway already persists on
      // consumption). Gated by its OWN trace, `mediaConsumption` (#25120) —
      // which inherits the effective read receipt when unset — exactly like
      // `getAttachmentStatusDetails`.
      const consumptionEntries = await this.prisma.attachmentStatusEntry.findMany({
        where: {
          messageId,
        },
        select: {
          attachmentId: true,
          participantId: true,
          lastPlayPositionMs: true,
          listenedComplete: true,
          lastWatchPositionMs: true,
          watchedComplete: true,
          listenSegments: true,
          watchSegments: true,
          viewCount: true,
          viewedLanguages: true,
        },
      });

      const consumptionByAttachment = new Map<
        string,
        Array<{
          participantId: string;
          displayName: string;
          avatarURL: string | null;
          lastPlayPositionMs: number | null;
          listenedComplete: boolean;
          lastWatchPositionMs: number | null;
          watchedComplete: boolean;
          /**
           * Portions réellement parcourues, un passage réécouté ne comptant
           * qu'une fois — de quoi dessiner une barre de couverture. C'est le
           * RÉSUMÉ : la trace détaillée, avec les motifs d'arrêt, n'est servie
           * que par `getAttachmentStatusDetails`, à l'ouverture de la feuille.
           */
          listenCoverage: Array<{ startMs: number; endMs: number }>;
          watchCoverage: Array<{ startMs: number; endMs: number }>;
          /** Nombre d'écoutes / visionnages ININTERROMPUS. */
          listenStretchCount: number;
          watchStretchCount: number;
          /** Nombre d'ouvertures, pour une image. */
          viewCount: number;
          viewedLanguages: string[];
        }>
      >();

      for (const entry of consumptionEntries) {
        const participant = mediaParticipantById.get(entry.participantId);
        if (!participant) continue; // orphan entry — participant deleted/banned/inactive

        const listenTrace = parsePlaybackTrace(entry.listenSegments);
        const watchTrace = parsePlaybackTrace(entry.watchSegments);

        // Ne garder que les lignes porteuses d'un signal de consommation. Le
        // compteur d'ouvertures et les langues comptent désormais au même titre
        // que la position : une image ouverte trois fois est une consommation,
        // même sans piste de lecture.
        const hasMediaSignal =
          entry.lastPlayPositionMs != null ||
          entry.listenedComplete ||
          entry.lastWatchPositionMs != null ||
          entry.watchedComplete ||
          entry.viewCount > 0 ||
          listenTrace.length > 0 ||
          watchTrace.length > 0 ||
          (entry.viewedLanguages?.length ?? 0) > 0;
        if (!hasMediaSignal) continue;

        const list = consumptionByAttachment.get(entry.attachmentId) ?? [];
        list.push({
          participantId: entry.participantId,
          displayName: participant.displayName,
          avatarURL: resolveParticipantAvatar(participant),
          lastPlayPositionMs: entry.lastPlayPositionMs ?? null,
          listenedComplete: entry.listenedComplete,
          lastWatchPositionMs: entry.lastWatchPositionMs ?? null,
          watchedComplete: entry.watchedComplete,
          listenCoverage: traceCoverage(listenTrace),
          watchCoverage: traceCoverage(watchTrace),
          listenStretchCount: listenTrace.length,
          watchStretchCount: watchTrace.length,
          viewCount: entry.viewCount ?? 0,
          viewedLanguages: entry.viewedLanguages ?? [],
        });
        consumptionByAttachment.set(entry.attachmentId, list);
      }

      const attachmentConsumption = Array.from(consumptionByAttachment.entries()).map(
        ([attachmentId, participants]) => ({
          attachmentId,
          participants,
          // Répartition par langue du média lui-même, calculée sur les SEULS
          // participants déjà retenus ci-dessus : ceux qui taisent leur
          // consommation sont sortis en amont et ne doivent pas reparaître par
          // ce biais.
          languageBreakdown: languageBreakdown(participants),
        })
      );

      // Compute not-seen participants (active but no cursor matching this message)
      const receivedIds = new Set(receivedBy.map(r => r.participantId));
      const readIds = new Set(readBy.map(r => r.participantId));
      const notSeenBy: Array<{ participantId: string; displayName: string; avatarURL: string | null }> = [];

      for (const p of participants) {
        if (p.id === message.senderId) continue;
        if (receivedIds.has(p.id) || readIds.has(p.id)) continue;
        notSeenBy.push({
          participantId: p.id,
          displayName: p.displayName,
          avatarURL: resolveParticipantAvatar(p),
        });
      }

      return {
        messageId,
        totalMembers,
        receivedCount: receivedBy.length,
        readCount: readBy.length,
        notSeenCount: notSeenBy.length,
        receivedBy,
        readBy,
        notSeenBy,
        attachmentConsumption,
        // Prisme linguistique du message : combien de lecteurs par version.
        // Dérivé de `readBy`, donc déjà purgé des participants qui refusent les
        // accusés de lecture. Un lecteur qui a basculé compte dans chacune des
        // versions qu'il a consultées — la somme peut dépasser `readCount`, et
        // c'est exact.
        languageBreakdown: languageBreakdown(readBy),
      };
    } catch (error) {
      logger.error(
        "[MessageReadStatus] Error getting message read status:",
        error
      );
      throw error;
    }
  }

  /**
   * Récupère les statuts de lecture pour plusieurs messages via les curseurs.
   *
   * Rend AUSSI les deux dates de seuil `deliveredToAllAt` / `readByAllAt` —
   * l'instant où le DERNIER destinataire a été servi, `null` tant qu'il en
   * manque un. Les colonnes homonymes de la ligne `Message` n'ont aucun
   * écrivain (`updateMessageComputedStatus` est un no-op assumé depuis le
   * passage aux curseurs) : les routes qui les lisaient servaient donc `null`
   * en permanence, y compris quand toute la conversation avait lu. Les dates se
   * dérivent ici de la MÊME union curseur/reçu figé que les compteurs, et
   * respectent donc le même retrait des opt-out `showReadReceipts`.
   */
  /**
   * @param historyFloor Plancher d'historique du LECTEUR pour cette
   *   conversation (`loadReaderHistoryFloor`), optionnel. #4179 : cette
   *   méthode sert des accusés NOMINATIFS potentiels en amont (comptes agrégés
   *   ici, mais alimentés par les mêmes curseurs/entrées figées que les vues
   *   nominatives) sur des `messageIds` fournis par l'appelant — sans plancher,
   *   un membre pouvait interroger le statut d'un message antérieur à son
   *   arrivée dans la conversation, alors que `GET /conversations/:id/status`
   *   applique ce même plancher pour la vue équivalente. Paramètre optionnel
   *   et par défaut `null` (= aucune restriction) : le seul appelant existant
   *   qui ne le fournit pas (`GET /conversations/:id/status`) filtre déjà ses
   *   `messageIds` en amont par le même plancher — ce paramètre est donc sans
   *   effet, jamais une régression, sur ce chemin-là.
   */
  async getConversationReadStatuses(
    conversationId: string,
    messageIds: string[],
    historyFloor: Date | null = null
  ): Promise<
    Map<
      string,
      {
        totalMembers: number;
        receivedCount: number;
        readCount: number;
        deliveredToAllAt: Date | null;
        readByAllAt: Date | null;
      }
    >
  > {
    try {
      // Les quatre lectures ne dépendent pas les unes des autres : les tenir en
      // séquence coûtait quatre allers-retours sur le chemin de rattrapage le
      // plus chaud du produit (la liste de messages les demande à chaque
      // démarrage à froid). Seul `_loadReadReceiptOptOuts` doit attendre — il
      // lui faut les participants.
      const [messages, allActiveParticipants, cursors, frozenEntries] = await Promise.all([
        this.prisma.message.findMany({
          where: applyHistoryFloor({ id: { in: messageIds }, conversationId }, historyFloor),
          select: { id: true, createdAt: true, senderId: true },
        }),
        this.prisma.participant.findMany({
          where: { conversationId, isActive: true },
          select: { id: true, userId: true },
        }),
        this.prisma.conversationReadCursor.findMany({
          where: { conversationId },
          select: { participantId: true, lastReadAt: true, lastDeliveredAt: true },
        }),
        // Précision absolue : les dates FIGÉES par message (write-once) priment sur
        // la dérivation curseur — même règle que `getMessageReadStatus` /
        // `getMessageStatusDetails`. Sans cette union, un curseur supprimé par
        // `cleanupObsoleteCursors` (son `lastReadMessageId` pointe vers un message
        // effacé) ferait disparaître un reçu de livraison/lecture figé toujours
        // valide → cette variante batch sous-comptait par rapport aux deux
        // méthodes mono-message pour EXACTEMENT les mêmes données.
        this.prisma.messageStatusEntry.findMany({
          where: { messageId: { in: messageIds }, conversationId },
          select: {
            messageId: true,
            participantId: true,
            deliveredAt: true,
            receivedAt: true,
            readAt: true,
          },
        }),
      ]);

      // Même règle que les trois autres lecteurs : l'opt-out est retiré avant
      // tout comptage, donc absent du numérateur comme du dénominateur.
      const optedOut = await this._loadReadReceiptOptOuts(allActiveParticipants);
      const activeParticipantIds = new Set(
        allActiveParticipants.filter(p => !optedOut.has(p.id)).map(p => p.id)
      );

      // Only consider cursors from active participants
      const activeCursors = cursors.filter(c => activeParticipantIds.has(c.participantId));
      const cursorByParticipant = new Map(activeCursors.map(c => [c.participantId, c]));

      const frozenByMessage = new Map<
        string,
        Map<string, { deliveredAt: Date | null; receivedAt: Date | null; readAt: Date | null }>
      >();
      for (const e of frozenEntries) {
        let inner = frozenByMessage.get(e.messageId);
        if (!inner) {
          inner = new Map();
          frozenByMessage.set(e.messageId, inner);
        }
        inner.set(e.participantId, e);
      }

      const statusMap = new Map<
        string,
        {
          totalMembers: number;
          receivedCount: number;
          readCount: number;
          deliveredToAllAt: Date | null;
          readByAllAt: Date | null;
        }
      >();

      for (const msg of messages) {
        const totalMembers = computeRecipientCount(activeParticipantIds, msg.senderId);
        let receivedCount = 0;
        let readCount = 0;
        // Le seuil « tous servis » date du DERNIER destinataire servi, jamais
        // du premier : c'est l'instant où la promesse devient vraie.
        let lastReceivedAt: Date | null = null;
        let lastReadAt: Date | null = null;

        // Union des participants ayant un curseur actif ET de ceux ayant un reçu
        // figé actif pour CE message (sender exclu). Un participant figé-seul
        // (curseur nettoyé) reste compté ; un figé dont le participant n'est plus
        // actif est ignoré — parité exacte avec `getMessageReadStatus`.
        const frozenForMsg = frozenByMessage.get(msg.id);
        const evaluatedParticipantIds = new Set<string>();
        for (const c of activeCursors) {
          if (c.participantId !== msg.senderId) evaluatedParticipantIds.add(c.participantId);
        }
        if (frozenForMsg) {
          for (const participantId of frozenForMsg.keys()) {
            if (participantId !== msg.senderId && activeParticipantIds.has(participantId)) {
              evaluatedParticipantIds.add(participantId);
            }
          }
        }

        for (const participantId of evaluatedParticipantIds) {
          const cursor = cursorByParticipant.get(participantId);
          const cursorDelivered = resolveCursorDeliveredAt({
            cursorLastDeliveredAt: cursor?.lastDeliveredAt ?? null,
            messageCreatedAt: msg.createdAt,
            cutover: getExactReadTrackingCutover(),
          });
          const frozen = frozenForMsg?.get(participantId);
          const readAt = resolveReadAt({
            frozenReadAt: frozen?.readAt ?? null,
            cursorLastReadAt: cursor?.lastReadAt ?? null,
            messageCreatedAt: msg.createdAt,
            cutover: getExactReadTrackingCutover(),
          });
          // « On ne lit pas ce qu'on n'a pas reçu » — la lecture est le
          // DERNIER repli de la réception. Sans elle, un participant qui
          // marque lu sans accusé de livraison comptait comme lecteur sans
          // compter comme destinataire : `Distribué 0` en face de `Lu 2`.
          const receivedAt = resolveReceivedAt({
            frozenReceivedAt: frozen?.receivedAt ?? null,
            frozenDeliveredAt: frozen?.deliveredAt ?? null,
            cursorDeliveredAt: cursorDelivered,
            readAt,
          });

          if (receivedAt) {
            receivedCount++;
            if (!lastReceivedAt || receivedAt > lastReceivedAt) lastReceivedAt = receivedAt;
          }
          if (readAt) {
            readCount++;
            if (!lastReadAt || readAt > lastReadAt) lastReadAt = readAt;
          }
        }

        // Aucune garde `totalMembers > 0` n'est nécessaire, et en ajouter une
        // serait du code qu'aucun test ne peut rougir : `totalMembers` ne vaut
        // zéro que si l'ensemble des destinataires évalués est vide, auquel cas
        // les deux maxima sont `null` de toute façon. Le seuil trivialement
        // franchi rend donc déjà `null`.
        statusMap.set(msg.id, {
          totalMembers,
          receivedCount,
          readCount,
          deliveredToAllAt: receivedCount >= totalMembers ? lastReceivedAt : null,
          readByAllAt: readCount >= totalMembers ? lastReadAt : null,
        });
      }

      return statusMap;
    } catch (error) {
      logger.error(
        "[MessageReadStatus] Error getting conversation read statuses:",
        error
      );
      throw error;
    }
  }

  /**
   * @param options.historyFloor Plancher d'historique du LECTEUR (voir
   *   `getConversationReadStatuses`), optionnel. #4179 : cette méthode sert la
   *   liste NOMINATIVE — identité + horodatage de chaque destinataire — de
   *   `GET /messages/:messageId/status-details`, sans jamais vérifier que le
   *   message demandé est postérieur à l'arrivée de l'appelant dans la
   *   conversation. C'était la SEULE des trois vues nominatives/agrégées de ce
   *   service à n'avoir aucun moyen de le faire, `getMessageReadStatus` et
   *   `getConversationReadStatuses` acceptant déjà ce plancher. Traité comme un
   *   message introuvable — même verdict, même message d'erreur — pour ne pas
   *   distinguer « n'existe pas » de « pas encore visible pour vous », ce que
   *   révélerait déjà la différence de comportement. `undefined`/`null` par
   *   défaut : sans lui, aucun changement de comportement pour l'appelant
   *   actuel (`routes/messages.ts`, hors territoire de ce correctif), qui devra
   *   le fournir pour clore la garde — voir le commentaire sur la route.
   */
  async getMessageStatusDetails(
    messageId: string,
    options: {
      offset?: number;
      limit?: number;
      filter?: "all" | "delivered" | "read" | "unread";
      historyFloor?: Date | null;
      /**
       * Mode fantôme (#25120) — le compte du LECTEUR, pour la réciprocité : s'il
       * ne partage pas ses accusés, il ne voit que sa propre ligne. Nul pour un
       * invité sans compte (qui partage).
       */
      viewerUserId?: string | null;
    } = {}
  ): Promise<{
    statuses: Array<{
      participantId: string;
      displayName: string;
      avatar?: string | null;
      deliveredAt: Date | null;
      receivedAt: Date | null;
      readAt: Date | null;
      readDevice?: string | null;
    }>;
    pagination: {
      total: number;
      limit: number;
      offset: number;
      hasMore: boolean;
    };
  }> {
    const { offset = 0, limit = 20, filter = "all", historyFloor = null, viewerUserId = null } = options;

    try {
      const message = await this.prisma.message.findUnique({
        where: { id: messageId },
        select: { createdAt: true, conversationId: true, senderId: true },
      });

      if (!message) throw new Error("Message not found");
      // #4179 — un message antérieur au plancher n'est pas « trouvé » pour ce
      // lecteur : même erreur que l'absence, pour que les deux cas restent
      // indiscernables de l'extérieur (cf. doc-comment de la méthode).
      if (historyFloor && message.createdAt < historyFloor) {
        throw new Error("Message not found");
      }

      // See `getMessageReadStatus` for the rationale: avoid `include` to
      // prevent Prisma from crashing on orphan cursors.
      const cursors = await this.prisma.conversationReadCursor.findMany({
        where: {
          conversationId: message.conversationId,
          participantId: { not: message.senderId },
        },
        select: {
          participantId: true,
          lastDeliveredAt: true,
          lastReadAt: true,
        },
      });

      // Précision absolue : les dates figées par message (write-once) priment
      // sur la dérivation curseur. Le fallback curseur ne sert que pour les
      // messages lus AVANT l'introduction du gel (legacy, sans entrée).
      const frozenEntries = await this.prisma.messageStatusEntry.findMany({
        where: { messageId },
        select: {
          participantId: true,
          deliveredAt: true,
          receivedAt: true,
          readAt: true,
          readDevice: true,
        },
      });
      const frozenByParticipant = new Map(
        frozenEntries.map(e => [e.participantId, e])
      );
      const cursorByParticipant = new Map(cursors.map(c => [c.participantId, c]));

      // UNION des participants ayant un curseur ET de ceux ayant un reçu figé
      // survivant (cf. getMessageReadStatus) : un curseur supprimé par
      // `cleanupObsoleteCursors` ne doit pas effacer un reçu de livraison/lecture
      // figé. Les rows participant sont résolues sur l'union — pas seulement sur
      // les ids de curseurs — sinon l'info d'affichage (displayName/avatar) du
      // participant figé-seul manquerait. L'expéditeur est exclu DES DEUX
      // sources (curseurs filtrés ci-dessus, entrées figées filtrées ici) :
      // il ne figure ni dans ses propres « Reçu par » ni « Vu par » — même
      // règle que `getMessageReadStatus` (§ « Denominator = active recipients
      // EXCLUDING the sender »).
      const evaluatedParticipantIds = Array.from(new Set([
        ...cursors.map(c => c.participantId),
        ...frozenEntries
          .filter(e => e.participantId !== message.senderId)
          .map(e => e.participantId),
      ]));

      const allParticipants = evaluatedParticipantIds.length
        ? await this.prisma.participant.findMany({
            where: {
              id: { in: evaluatedParticipantIds },
              isActive: true,
            },
            select: {
              id: true,
              userId: true,
              displayName: true,
              avatar: true,
              user: { select: { avatar: true } },
            },
          })
        : [];

      // Absents de `participantById`, les opt-out sont ignorés par la boucle
      // (`continue` sur participant introuvable) et disparaissent donc aussi
      // bien de la liste que de son total.
      const optedOut = await nominativeTraceOptOuts(this.prisma, allParticipants, viewerUserId, 'read');
      const participants = allParticipants.filter(p => !optedOut.has(p.id));

      const participantById = new Map(
        participants.map(p => [p.id, p])
      );

      let results: Array<{
        participantId: string;
        displayName: string;
        avatar?: string | null;
        deliveredAt: Date | null;
        receivedAt: Date | null;
        readAt: Date | null;
        readDevice?: string | null;
      }> = [];

      for (const participantId of evaluatedParticipantIds) {
        const participant = participantById.get(participantId);
        if (!participant) continue; // orphan or inactive

        const cursor = cursorByParticipant.get(participantId);
        const cursorDelivered = resolveCursorDeliveredAt({
          cursorLastDeliveredAt: cursor?.lastDeliveredAt ?? null,
          messageCreatedAt: message.createdAt,
          cutover: getExactReadTrackingCutover(),
        });
        const frozen = frozenByParticipant.get(participantId);
        // `deliveredAt` est SERVI tel quel, et gouverne le filtre « delivered »
        // douze lignes plus bas : il voyage À CÔTÉ de `receivedAt` et porte le
        // même repli, donc la même borne. Le corriger seul aurait laissé le
        // panneau « Qui a vu » annoncer une date de remise que le compteur
        // venait de retirer.
        const deliveredAt = frozen?.deliveredAt ?? cursorDelivered;
        const readAt = resolveReadAt({
          frozenReadAt: frozen?.readAt ?? null,
          cursorLastReadAt: cursor?.lastReadAt ?? null,
          messageCreatedAt: message.createdAt,
          cutover: getExactReadTrackingCutover(),
        });
        // « On ne lit pas ce qu'on n'a pas reçu » — la lecture est le
        // DERNIER repli de la réception. Sans elle, un participant qui
        // marque lu sans accusé de livraison comptait comme lecteur sans
        // compter comme destinataire : `Distribué 0` en face de `Lu 2`.
        const receivedAt = resolveReceivedAt({
          frozenReceivedAt: frozen?.receivedAt ?? null,
          frozenDeliveredAt: frozen?.deliveredAt ?? null,
          cursorDeliveredAt: cursorDelivered,
          readAt,
        });
        const readDevice = frozen?.readDevice ?? null;

        if (filter === "delivered" && !deliveredAt) continue;
        if (filter === "read" && !readAt) continue;
        if (filter === "unread" && readAt) continue;

        results.push({
          participantId,
          displayName: participant.displayName,
          avatar: resolveParticipantAvatar(participant),
          deliveredAt,
          receivedAt,
          readAt,
          readDevice,
        });
      }

      const total = results.length;
      const pagedResults = results.slice(offset, offset + limit);

      return {
        statuses: pagedResults,
        pagination: {
          total,
          limit,
          offset,
          hasMore: offset + limit < total,
        },
      };
    } catch (error) {
      logger.error(
        "[MessageReadStatus] Error getting message status details:",
        error
      );
      throw error;
    }
  }

  /**
   * Les participants de la conversation d'une pièce jointe qui ont désactivé
   * leurs accusés de lecture — le LECTEUR excepté (#3907).
   *
   * Le lot d'origine (`read-exactness-design` § 5) a posé la réciprocité sur
   * cinq sites de ce fichier, tous sur le chemin TEXTE. Celui-ci construisait
   * ses participants par une requête à lui, sans jamais passer par la règle.
   *
   * > Une préférence appliquée sur cinq portes et pas sur la sixième ne
   * > protège pas « presque » : elle protège ce que l'utilisateur voit le
   * > moins. Un accusé texte se lit d'un coup d'œil ; une position d'écoute,
   * > une couverture de segments et une liste de langues consultées disent
   * > combien de fois et jusqu'où — et c'est cette porte-là qui restait ouverte.
   *
   * Fail-closed sur l'absence de lecteur : sans `viewerUserId`, personne n'est
   * excepté. Une exception fabriquée serait pire que pas d'exception.
   */
  private async _attachmentReadReceiptOptOuts(
    attachmentId: string,
    viewerUserId?: string
  ): Promise<string[]> {
    // ── UNE LISTE QUI SOUSTRAIT DOIT ÊTRE LARGE (#20103) ────────────────────
    //
    // Aucun `where`, donc TOUS les participants — partis, retirés, désactivés,
    // bannis — et aucune loi de participation jugée ensuite. C'est voulu, et la
    // raison est dans l'USAGE : cette liste ne nomme pas une audience, elle sert
    // à RETIRER des lignes du relevé d'accusés (ci-dessous, `optedOut`).
    //
    // La resserrer ferait donc l'inverse de ce qu'une garde doit faire : un
    // membre banni qui avait coupé ses accusés sortirait de l'ensemble des
    // opt-out, et son horodatage de lecture REPARAÎTRAIT dans le relevé. Ce qui
    // protège ici, c'est l'étendue — exactement comme pour l'annuaire
    // d'appareils que #20093 laisse large pour cette raison précise.
    //
    // (Ce qui borne la VISIBILITÉ du relevé est une autre porte, en amont :
    // `getAttachmentStatusDetails` et son plancher d'historique.)
    const attachment = await this.prisma.messageAttachment.findUnique({
      where: { id: attachmentId },
      select: {
        message: {
          select: {
            conversation: {
              select: {
                participants: { select: { id: true, userId: true } },
              },
            },
          },
        },
      },
    });

    const participants = attachment?.message?.conversation?.participants ?? [];
    if (participants.length === 0) return [];

    // Mode fantôme (#25120) : la trace d'un média est sa CONSOMMATION (hérite
    // de l'accusé de lecture effectif), réciproque et fermée sur l'échec.
    const optedOut = await nominativeTraceOptOuts(this.prisma, participants, viewerUserId, 'mediaConsumption');
    return participants
      .filter(p => optedOut.has(p.id))
      .filter(p => !(viewerUserId && p.userId === viewerUserId))
      .map(p => p.id);
  }

  async getAttachmentStatusDetails(
    attachmentId: string,
    options: {
      offset?: number;
      limit?: number;
      filter?: "all" | "viewed" | "downloaded" | "listened" | "watched";
      /**
       * Le LECTEUR, pour que sa propre ligne lui reste visible même s'il a
       * désactivé ses accusés — même convention que les cinq portes texte
       * (#3907). Absent, la porte est fail-closed : tous les opt-out
       * disparaissent, y compris le demandeur.
       */
      viewerUserId?: string;
      /**
       * #7357 — plancher d'historique du lecteur. Un attachment antérieur
       * au plancher n'existe pas pour ce lecteur — même erreur que
       * l'absence, pour que les deux cas restent indiscernables de
       * l'extérieur.
       */
      historyFloor?: Date | null;
    } = {}
  ): Promise<{
    statuses: Array<{
      participantId: string;
      username: string;
      avatar?: string | null;
      viewedAt: Date | null;
      downloadedAt: Date | null;
      listenedAt: Date | null;
      watchedAt: Date | null;
      listenCount: number;
      watchCount: number;
      listenedComplete: boolean;
      watchedComplete: boolean;
      lastPlayPositionMs: number | null;
      lastWatchPositionMs: number | null;
      /**
       * Trace de l'interaction : une entrée par écoute réellement continue,
       * dans l'ordre du temps, avec ce qui y a mis fin. Servie ici et nulle
       * part ailleurs — c'est la vue de détail, ouverte à la demande.
       */
      listenStretches: Array<{ startMs: number; endMs: number; endedBy: string }>;
      watchStretches: Array<{ startMs: number; endMs: number; endedBy: string }>;
      /** Portions parcourues, doublons fusionnés — pour la barre de couverture. */
      listenCoverage: Array<{ startMs: number; endMs: number }>;
      watchCoverage: Array<{ startMs: number; endMs: number }>;
      /**
       * Durée réellement couverte. Comparée à `totalListenDurationMs`, qui
       * compte les replays, l'écart dit que des passages ont été REVUS.
       */
      coveredListenMs: number;
      coveredWatchMs: number;
      /** Nombre d'ouvertures d'une image. */
      viewCount: number;
      /** Versions linguistiques consommées par ce participant. */
      viewedLanguages: string[];
    }>;
    /** Répartition des consommateurs par version linguistique. */
    languageBreakdown: Array<{ language: string; count: number }>;
    pagination: {
      total: number;
      limit: number;
      offset: number;
      hasMore: boolean;
    };
  }> {
    const { offset = 0, limit = 20, filter = "all", viewerUserId, historyFloor = null } = options;

    try {
      // #7357 — même garde que `getMessageStatusDetails` (#4179). Un attachment
      // orphelin (`messageId` nul) n'a pas d'historique à ouvrir : refusé.
      const attachment = await this.prisma.messageAttachment.findUnique({
        where: { id: attachmentId },
        select: { message: { select: { createdAt: true } } },
      });

      if (!attachment?.message) throw new Error("Attachment not found");
      if (historyFloor && attachment.message.createdAt < historyFloor) {
        throw new Error("Attachment not found");
      }

      const whereClause: any = { attachmentId };
      if (filter === "viewed") whereClause.viewedAt = { not: null };
      else if (filter === "downloaded")
        whereClause.downloadedAt = { not: null };
      else if (filter === "listened") whereClause.listenedAt = { not: null };
      else if (filter === "watched") whereClause.watchedAt = { not: null };

      // #3907 — la réciprocité `showReadReceipts` gouverne AUSSI la
      // consommation audio/vidéo. Cette porte servait position d'écoute,
      // couverture des segments, indicateur « terminé » et langues consultées
      // d'un participant qui a désactivé ses accusés — des données plus
      // intimes que l'accusé texte qu'il a explicitement refusé.
      //
      // L'exclusion entre dans le `whereClause`, pas dans une boucle après
      // coup, et c'est la seule forme correcte ICI : `total` vient d'un
      // `count` SÉPARÉ sur ce même `where`. Filtré en JS, la page rétrécirait
      // pendant que le total resterait entier — le compte dirait alors
      // exactement ce que l'exclusion cache, et `hasMore` mentirait par-dessus.
      const exclus = await this._attachmentReadReceiptOptOuts(attachmentId, viewerUserId);
      if (exclus.length > 0) whereClause.participantId = { notIn: exclus };

      const total = await this.prisma.attachmentStatusEntry.count({
        where: whereClause,
      });

      // Avoid `include: { participant }` to stay resilient if a status
      // entry outlives its participant (same orphan-row risk as
      // ConversationReadCursor). Fetch participants in bulk and join in JS.
      const statuses = await this.prisma.attachmentStatusEntry.findMany({
        where: whereClause,
        take: limit,
        skip: offset,
        orderBy: { createdAt: "desc" },
        select: {
          participantId: true,
          viewedAt: true,
          downloadedAt: true,
          listenedAt: true,
          watchedAt: true,
          listenCount: true,
          watchCount: true,
          listenedComplete: true,
          watchedComplete: true,
          lastPlayPositionMs: true,
          lastWatchPositionMs: true,
          listenSegments: true,
          watchSegments: true,
          viewCount: true,
          viewedLanguages: true,
        },
      });

      const participants = statuses.length
        ? await this.prisma.participant.findMany({
            where: { id: { in: statuses.map(s => s.participantId) } },
            select: {
              id: true,
              displayName: true,
              avatar: true,
              user: { select: { avatar: true } },
            },
          })
        : [];

      const participantById = new Map(
        participants.map(p => [p.id, p])
      );

      const enrichedStatuses = statuses
        .map((s) => {
          const participant = participantById.get(s.participantId);
          if (!participant) return null; // skip orphan rows
          const listenStretches = parsePlaybackTrace(s.listenSegments);
          const watchStretches = parsePlaybackTrace(s.watchSegments);
          const listenCoverage = traceCoverage(listenStretches);
          const watchCoverage = traceCoverage(watchStretches);
          return {
            participantId: s.participantId,
            username: participant.displayName || "Unknown",
            avatar: resolveParticipantAvatar(participant),
            viewedAt: s.viewedAt,
            downloadedAt: s.downloadedAt,
            listenedAt: s.listenedAt,
            watchedAt: s.watchedAt,
            listenCount: s.listenCount,
            watchCount: s.watchCount,
            listenedComplete: s.listenedComplete,
            watchedComplete: s.watchedComplete,
            lastPlayPositionMs: s.lastPlayPositionMs,
            lastWatchPositionMs: s.lastWatchPositionMs,
            listenStretches,
            watchStretches,
            listenCoverage,
            watchCoverage,
            coveredListenMs: coveredDurationMs(listenCoverage),
            coveredWatchMs: coveredDurationMs(watchCoverage),
            viewCount: s.viewCount ?? 0,
            viewedLanguages: s.viewedLanguages ?? [],
          };
        })
        .filter((s): s is NonNullable<typeof s> => s !== null);

      return {
        statuses: enrichedStatuses,
        // Calculée sur la PAGE, comme le reste de la charge : au-delà, il
        // faudrait relire toute la table pour un chiffre que la pagination
        // rendrait de toute façon incohérent avec ce qui est affiché.
        languageBreakdown: languageBreakdown(enrichedStatuses),
        pagination: {
          total,
          limit,
          offset,
          hasMore: offset + statuses.length < total,
        },
      };
    } catch (error) {
      logger.error(
        "[MessageReadStatus] Error getting attachment status details:",
        error
      );
      throw error;
    }
  }

  /**
   * **Consommation d'un média — DÉLÉGUÉE** à
   * `MessageMediaConsumptionService` (#4605).
   *
   * Les six signatures restent ici, à l'identique : deux routes
   * (`messages-writes.ts`, `messages-reads.ts`) et les suites de tests les
   * appellent sur CE service. Le découpage est interne, aucun appelant ne
   * change. Les corps vivent dans le module frère, avec le helper privé
   * `updateAttachmentComputedStatus` qu'eux seuls employaient.
   */
  async recordMessageLanguageView(
    participantId: string,
    messageId: string,
    language: string | null | undefined
  ): Promise<void> {
    return this.media.recordMessageLanguageView(participantId, messageId, language);
  }

  async markAudioAsListened(
    participantId: string,
    attachmentId: string,
    options?: {
      playPositionMs?: number;
      complete?: boolean;
      /** Écoutes réellement continues depuis le dernier rapport. */
      stretches?: readonly unknown[];
      /** Version linguistique consommée (piste traduite, transcription). */
      language?: string | null;
    }
  ): Promise<MediaConsumptionServed> {
    return this.media.markAudioAsListened(participantId, attachmentId, options);
  }

  async markVideoAsWatched(
    participantId: string,
    attachmentId: string,
    options?: {
      watchPositionMs?: number;
      complete?: boolean;
      /** Visionnages réellement continus depuis le dernier rapport. */
      stretches?: readonly unknown[];
      /** Version linguistique consommée (sous-titres, piste doublée). */
      language?: string | null;
    }
  ): Promise<MediaConsumptionServed> {
    return this.media.markVideoAsWatched(participantId, attachmentId, options);
  }

  async markImageAsViewed(
    participantId: string,
    attachmentId: string,
    options?: {
      viewDurationMs?: number;
      wasZoomed?: boolean;
      /** Version linguistique de la légende ou du texte incrusté consulté. */
      language?: string | null;
    }
  ): Promise<void> {
    return this.media.markImageAsViewed(participantId, attachmentId, options);
  }

  async markAttachmentAsDownloaded(
    participantId: string,
    attachmentId: string
  ): Promise<void> {
    return this.media.markAttachmentAsDownloaded(participantId, attachmentId);
  }

  async getAttachmentStatus(
    attachmentId: string,
    participantId: string
  ): Promise<{
    viewed: boolean;
    downloaded: boolean;
    listened: boolean;
    watched: boolean;
    listenCount: number;
    watchCount: number;
    listenedComplete: boolean;
    watchedComplete: boolean;
    lastPlayPositionMs: number | null;
    lastWatchPositionMs: number | null;
  } | null> {
    return this.media.getAttachmentStatus(attachmentId, participantId);
  }

  async getLatestMessageSummary(
    conversationId: string
  ): Promise<{ totalMembers: number; deliveredCount: number; readCount: number; messageId?: string }> {
    try {
      // #9629 — le résumé part à TOUTE la conversation : il ne nomme jamais un avis de capture.
      const latestMessage = await this.prisma.message.findFirst({
        where: withoutCaptureNotices({ conversationId, deletedAt: null }),
        orderBy: { createdAt: 'desc' },
        select: { id: true, createdAt: true, senderId: true }
      });

      if (!latestMessage) {
        return { totalMembers: 0, deliveredCount: 0, readCount: 0 };
      }

      const allActiveParticipants = await this.prisma.participant.findMany({
        where: { conversationId, isActive: true, id: { not: latestMessage.senderId } },
        select: { id: true, userId: true }
      });

      // Ce résumé alimente les events READ_STATUS_UPDATED diffusés à toute la
      // conversation. Sans ce filtre, la lecture d'un participant opt-out y
      // ressortait, contournant le gate d'émission posé côté route.
      const optedOut = await this._loadReadReceiptOptOuts(allActiveParticipants);
      const activeParticipants = allActiveParticipants.filter(p => !optedOut.has(p.id));
      const totalMembers = activeParticipants.length;
      const activeIds = new Set(activeParticipants.map(p => p.id));

      const cursors = await this.prisma.conversationReadCursor.findMany({
        where: { conversationId, participantId: { not: latestMessage.senderId } },
        select: { participantId: true, lastDeliveredAt: true, lastReadAt: true }
      });

      // Only count cursors from active participants
      const activeCursors = cursors.filter(c => activeIds.has(c.participantId));
      const cursorByParticipant = new Map(activeCursors.map(c => [c.participantId, c]));

      // Précision absolue : les dates FIGÉES par message (write-once) priment sur la
      // dérivation curseur — même union que getMessageReadStatus /
      // getConversationReadStatuses / getMessageStatusDetails. Sans elle, un curseur
      // supprimé par `cleanupObsoleteCursors` (son lastReadMessageId pointe vers un
      // message effacé) ferait disparaître un reçu de livraison/lecture figé toujours
      // valide, et ce résumé — qui alimente le champ `summary` des events
      // READ_STATUS_UPDATED émis à l'expéditeur — sous-compterait par rapport aux
      // méthodes mono-message (coche livré/lu qui régresse chez l'expéditeur).
      const frozenEntries = await this.prisma.messageStatusEntry.findMany({
        where: { messageId: latestMessage.id, conversationId },
        select: { participantId: true, deliveredAt: true, receivedAt: true, readAt: true }
      });
      const frozenByParticipant = new Map(
        frozenEntries
          .filter(e => e.participantId !== latestMessage.senderId && activeIds.has(e.participantId))
          .map(e => [e.participantId, e])
      );

      // Union des participants ayant un curseur actif ET de ceux ayant un reçu figé
      // survivant pour CE message (sender exclu, inactifs ignorés) — parité exacte
      // avec les trois méthodes sœurs.
      const evaluatedParticipantIds = new Set<string>([
        ...activeCursors.map(c => c.participantId),
        ...frozenByParticipant.keys(),
      ]);

      let deliveredCount = 0;
      let readCount = 0;
      for (const participantId of evaluatedParticipantIds) {
        const cursor = cursorByParticipant.get(participantId);
        const cursorDelivered = resolveCursorDeliveredAt({
          cursorLastDeliveredAt: cursor?.lastDeliveredAt ?? null,
          messageCreatedAt: latestMessage.createdAt,
          cutover: getExactReadTrackingCutover(),
        });
        const frozen = frozenByParticipant.get(participantId);
        const readAt = resolveReadAt({
          frozenReadAt: frozen?.readAt ?? null,
          cursorLastReadAt: cursor?.lastReadAt ?? null,
          messageCreatedAt: latestMessage.createdAt,
          cutover: getExactReadTrackingCutover(),
        });
        // « On ne lit pas ce qu'on n'a pas reçu » — la lecture est le
        // DERNIER repli de la réception. Sans elle, un participant qui
        // marque lu sans accusé de livraison comptait comme lecteur sans
        // compter comme destinataire : `Distribué 0` en face de `Lu 2`.
        const receivedAt = resolveReceivedAt({
          frozenReceivedAt: frozen?.receivedAt ?? null,
          frozenDeliveredAt: frozen?.deliveredAt ?? null,
          cursorDeliveredAt: cursorDelivered,
          readAt,
        });

        if (receivedAt) deliveredCount++;
        if (readAt) readCount++;
      }

      // #7433 — le résumé NOMME le message qu'il décrit. Le dernier message du
      // fil n'est pas forcément celui de l'expéditeur qui reçoit l'événement :
      // quand c'est celui du PAIR, ces compteurs disent si l'expéditeur, lui,
      // l'a lu. Un client qui ne sait pas de quel message il s'agit les
      // applique aux siens — de faux « Lu » sur des messages jamais ouverts.
      return { totalMembers, deliveredCount, readCount, messageId: latestMessage.id };
    } catch (error) {
      logger.error('[MessageReadStatus] Error computing summary:', error);
      return { totalMembers: 0, deliveredCount: 0, readCount: 0 };
    }
  }

  // No-op method replacing legacy implementation
  async updateMessageComputedStatus(_messageId: string): Promise<void> {
    // Legacy: Computed fields are no longer stored on Message to improve write performance.
    // Read statuses are computed dynamically via cursors.
    return;
  }

  async cleanupObsoleteCursors(conversationId: string): Promise<number> {
    try {
      const cursors = await this.prisma.conversationReadCursor.findMany({
        where: { conversationId },
        select: { id: true, lastReadMessageId: true },
      });

      if (cursors.length === 0) {
        return 0;
      }

      const messageIds = cursors
        .map((c) => c.lastReadMessageId)
        .filter((id): id is string => id !== null);

      const existingMessages = await this.prisma.message.findMany({
        where: {
          id: { in: messageIds },
          deletedAt: null,
        },
        select: { id: true },
      });

      const existingMessageIds = new Set(existingMessages.map((m) => m.id));

      const obsoleteCursorIds = cursors
        .filter(
          (c) =>
            c.lastReadMessageId && !existingMessageIds.has(c.lastReadMessageId)
        )
        .map((c) => c.id);

      if (obsoleteCursorIds.length > 0) {
        await this.prisma.conversationReadCursor.deleteMany({
          where: { id: { in: obsoleteCursorIds } },
        });
      }

      logger.info(
        `✅ [MessageReadStatus] Cleaned up ${obsoleteCursorIds.length} obsolete cursors in conversation ${conversationId}`
      );
      return obsoleteCursorIds.length;
    } catch (error) {
      logger.error("[MessageReadStatus] Error cleaning up cursors", error);
      throw error;
    }
  }
}
