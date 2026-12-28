import { PARTICIPATION_VIVANTE } from '@meeshy/shared/utils/participation-vivante';
import { RECEIPTS_MAX_WRITE_MESSAGE_IDS } from "../services/messaging/receiptLimits";
import {
  READ_FLOOR_SELECT,
  type ReadFloorCursor,
} from "../services/messaging/readFloor";
import type { FastifyInstance } from "fastify";
import { SERVER_EVENTS, ROOMS } from "@meeshy/shared/types/socketio-events";
import type {
  ReadStatusUpdatedEventData,
  ReadStatusSummary,
} from "@meeshy/shared/types/socketio-events";
import type { ConversationBridge } from "@meeshy/shared/types/conversation-bridge";
import type { TraceKind } from "@meeshy/shared/utils/trace-visibility";
import {
  emitToConversationParticipants,
  type ConversationRoomEmitter,
  type ParticipantRoomTarget,
} from "./emitToConversationParticipants.js";
import { maskedReadersByMessage } from "./maskedReaders.js";
import { authorsOfLot } from "./receiptLotAudience.js";
import { oweReceipt, receiptSaid, type ReceiptDebt } from "./owedReceipts.js";
import { bridgeComputed, bridgeNotComputed } from "./unreadBridgeField.js";

import { KeyedMutex } from "../utils/keyed-mutex.js";
import { enhancedLogger } from "../utils/logger-enhanced.js";
import { getSharedNotificationService } from "../services/notifications/notification-service-registry.js";

const logger = enhancedLogger.child({ module: "BroadcastReadStatus" });

// #26650 — les accusés d'un lecteur sur un fil partent à leur TOUR, chacun lisant son résumé au sien : la remise dite
// par la page de messages arrivait sinon après la lecture qui la suit, et faisait redescendre la coche.
const turns = new KeyedMutex();

/**
 * Le plafond du mode PAR MESSAGE — au-delà, le lot cesse d'être DÉCLARÉ et la
 * diffusion retombe sur l'agrégat (#20978, audit adversarial du lot).
 *
 * **Pourquoi la défense est ICI et pas chez l'appelant.** Les trois portes REST
 * plafonnent à la source — `RECEIPTS_MAX_WRITE_MESSAGE_IDS` (200),
 * `RECEIPTS_MAX_READ_MESSAGE_IDS` (100), refusés en 400 par
 * `vetReportedMessages` ET par le `maxItems` du schéma — mais le drain de
 * reconnexion n'est borné que par la FILE (`DELIVERY_QUEUE_MAX_PER_USER`, 500).
 * Une absence de 48 h pouvait donc faire partir **500**
 * `read-status:updated`, chacun chaîné sur la room de conversation plus celle de
 * CHAQUE participant, sur le chemin qu'une tempête de reconnexion emprunte en
 * cohorte. Cette unité est celle qui ÉMET : c'est à elle de borner ce qu'elle
 * émet, et le prochain appelant à déclarer un lot n'aura pas lu le site d'en
 * face.
 *
 * **Le lot n'est pas TRONQUÉ**, et la nuance est tout l'arbitrage : tronquer
 * priverait silencieusement les ids évincés de tout accusé, ce qui est le
 * défaut que #20978 ferme, à plus petite échelle. Ne plus le DÉCLARER rend
 * exactement le comportement d'avant #20978 — un résumé agrégé, que le client
 * complète de toute façon par le refetch qu'il a déjà armé sur
 * `message:pending-delivered`.
 *
 * La valeur suit le plafond d'ÉCRITURE le plus large du dépôt plutôt qu'un
 * nombre neuf : un lot trop grand pour être écrit en une fois n'a pas de raison
 * d'être diffusé en une fois.
 */
export const PER_MESSAGE_FANOUT_MAX = RECEIPTS_MAX_WRITE_MESSAGE_IDS;

/**
 * Les deux lectures dont la diffusion a besoin, nommées par ce qu'elles
 * répondent plutôt que par la classe qui les porte. `MessageReadStatusService`
 * les satisfait structurellement ; un test n'a pas à instancier le service
 * entier pour vérifier une règle de diffusion.
 */
/** Le lecteur pour qui un résumé se calcule ; absent : un résumé d'éventail. */
export type ReadStatusSummaryViewer = { readonly viewerUserId?: string | null };

export interface ReadStatusSummarySource {
  getLatestMessageSummary(conversationId: string, viewer?: ReadStatusSummaryViewer): Promise<ReadStatusSummary>;
  /**
   * La MESURE du non-lu de l'acteur, verdict COMPRIS (#20825) — jamais la
   * projection `getUnreadCount`, qui rend zéro aussi bien pour « tout lu » que
   * pour « la base n'a pas répondu » et pour « ce participant n'existe pas
   * dans cette conversation ». Sur ce chemin, un zéro de repli affirmait à
   * l'acteur « tu as tout lu, lâche ton pont » au moment précis où le
   * doc-comment de ce fichier explique qu'une lecture exacte-partielle laisse
   * légitimement des non-lus.
   */
  measureUnreadCount(
    participantId: string,
    conversationId: string,
  ): Promise<{ readonly count: number; readonly complete: boolean }>;
  /**
   * G-5 (#7347) — un résumé PAR message, pour l'arriéré FIGÉ d'un accusé exact
   * (`args.messageIds`). Même moteur que `GET …/receipts`
   * (`routes/conversations/receipts.ts`, `detail=summary`) :
   * `MessageReadStatusService.getConversationReadStatuses` le satisfait déjà,
   * sans qu'aucune ligne n'y soit ajoutée. Optionnel — un collaborateur qui ne
   * l'implémente pas retombe simplement sur `getLatestMessageSummary`, jamais
   * une erreur.
   */
  getConversationReadStatuses?(
    conversationId: string,
    messageIds: string[],
    historyFloor: Date | null,
    viewer?: ReadStatusSummaryViewer,
  ): Promise<
    Map<
      string,
      {
        totalMembers: number;
        receivedCount: number;
        readCount: number;
        readByAllAt: Date | null;
      }
    >
  >;
}

/** La préférence qui autorise — ou tait — l'accusé. `PrivacyPreferencesService`. */
export interface ReadReceiptVisibility {
  shouldShowReadReceipts(
    userId: string,
    isAnonymous: boolean,
  ): Promise<boolean>;
  /**
   * La RÉCIPROCITÉ du mode fantôme (#25120) : les comptes, parmi ces lecteurs,
   * qui ne partagent pas cette trace et ne reçoivent donc celle de personne.
   * REQUISE : une porte qui ne sait pas la poser ne diffuse pas.
   */
  readersWithholdingTrace(
    readers: ReadonlyArray<{ readonly userId?: string | null }>,
    kind: TraceKind,
  ): Promise<ReadonlySet<string>>;
  /**
   * Le Sang n'est pas un fantôme (#25217) : les comptes, parmi ces lecteurs, du
   * même Sang que l'acteur. Absente ou en échec ⇒ personne (le fantôme vaut).
   */
  readersBloodBondedTo?(
    subjectUserId: string,
    readers: ReadonlyArray<{ readonly userId?: string | null }>,
  ): Promise<ReadonlySet<string>>;
}

/**
 * Les comptes, parmi les lecteurs, du même Sang que l'acteur. Lu seulement
 * quand quelqu'un retient (`needed`), en UNE lecture ; fermé sur l'échec.
 */
async function bloodBondedReaders(
  visibility: ReadReceiptVisibility,
  actorUserId: string | null,
  readers: ReadonlyArray<{ readonly userId?: string | null }>,
  needed: boolean,
): Promise<readonly string[]> {
  const others = readers.filter((reader) => reader.userId && reader.userId !== actorUserId);
  if (!needed || !actorUserId || others.length === 0) return [];
  const bonded = await Promise.resolve()
    .then(() => visibility.readersBloodBondedTo?.(actorUserId, others) ?? new Set<string>())
    .catch((error: unknown) => {
      logger.warn("blood bonds unreadable — ghost mode applies to the receipt", { error });
      return new Set<string>();
    });
  return [...bonded].filter((userId) => userId !== actorUserId);
}

/**
 * Les rooms personnelles à RETIRER de l'éventail : celles des lecteurs qui ne
 * partagent pas la trace de cet accusé (`received` ⇒ la remise, `read` ⇒ la
 * lecture). `.except()` les retire de TOUTE la chaîne, room de conversation
 * comprise — c'est ce qui rend la réciprocité vraie pour un fil ouvert.
 *
 * L'acteur n'y est jamais : il a passé la porte du sujet, et se cacher n'est
 * pas s'aveugler soi-même. Une lecture qui lève les retire TOUS (repli fermé) :
 * un accusé retenu se rattrape, un accusé servi à un fantôme non.
 */
async function withheldReaderRooms(
  visibility: ReadReceiptVisibility,
  readers: ReadonlyArray<{ readonly userId?: string | null }>,
  kind: TraceKind,
  actorUserId: string | null,
): Promise<readonly string[]> {
  const registered = readers.filter((reader) => reader.userId && reader.userId !== actorUserId);
  if (registered.length === 0) return [];
  const withheld = await Promise.resolve()
    .then(() => visibility.readersWithholdingTrace(registered, kind))
    .catch((error: unknown) => {
    logger.warn("reader trace preferences unreadable — receipt withheld from every account", { kind, error });
    return new Set(registered.map((reader) => reader.userId as string));
  });
  return [...withheld].filter((userId) => userId !== actorUserId).map((userId) => ROOMS.user(userId));
}

/**
 * Mode fantôme (#25121) — un accusé de REMISE porte aussi `readCount` et
 * `readByAllAt`. Les comptes qui partagent la remise mais taisent leur lecture
 * reçoivent l'accusé sans la lecture des autres : leurs rooms personnelles,
 * retirées de l'éventail, reçoivent une copie aux compteurs de lecture nuls.
 * L'acteur compris, puisqu'il est lui aussi lecteur du résumé. Fermé sur l'échec.
 */
async function readMaskedRooms(
  visibility: ReadReceiptVisibility,
  readers: ReadonlyArray<{ readonly userId?: string | null }>,
  deliveryWithheld: ReadonlyArray<string>,
): Promise<readonly string[]> {
  const registered = readers.filter((reader) => reader.userId);
  if (registered.length === 0) return [];
  const withholdingRead = await Promise.resolve()
    .then(() => visibility.readersWithholdingTrace(registered, "read"))
    .catch((error: unknown) => {
      logger.warn("reader read preferences unreadable — read counters withheld from every account", { error });
      return new Set(registered.map((reader) => reader.userId as string));
    });
  return [...withholdingRead]
    .map((userId) => ROOMS.user(userId))
    .filter((room) => !deliveryWithheld.includes(room));
}

const withoutReadCounters = (summary: ReadStatusSummary): ReadStatusSummary => ({
  ...summary,
  readCount: 0,
  readByAllAt: null,
});

/**
 * Ce que cette diffusion demande à `ConversationBridgeService` — G-123,
 * quatrième et dernier émetteur de `conversation:unread-updated` à être
 * instruit (cycle 63). Interface STRUCTURELLE, comme celle du fan-out d'envoi
 * (`UnreadBridgeBuilder`) : cette unité reste testable sans construire un vrai
 * `PrismaClient`.
 *
 * La passe demandée est celle par CONVERSATIONS (`buildBridgeData`) avec UN
 * seul candidat — ici il y a un lecteur et une conversation, donc les deux
 * passes du service se valent en coût, et c'est celle dont le paramètre
 * `cursorsByParticipant` permet de ne pas relire ce qu'on vient de lire.
 *
 * Aucun `agent` (G-127), et l'interface ne l'expose pas : l'étage agent reste
 * réservé à `GET /conversations`. Un accusé de lecture ne paie pas
 * d'aller-retour HTTP.
 */
export interface ReadStatusBridgeBuilder {
  buildBridgeData(params: {
    readonly viewerId: string;
    readonly candidates: readonly {
      readonly conversationId: string;
      readonly unreadCount: number;
    }[];
    readonly cursorsByParticipant?: ReadonlyMap<string, ReadFloorCursor>;
  }): Promise<ReadonlyMap<string, { readonly bridge: ConversationBridge }>>;
}

export interface ReadStatusBroadcastDeps {
  io: ConversationRoomEmitter | null | undefined;
  prisma: FastifyInstance["prisma"];
  readStatusService: ReadStatusSummarySource;
  privacyPreferencesService: ReadReceiptVisibility;
  /**
   * Optionnel — absent : la forme courte d'avant, `{conversationId,
   * unreadCount}`. Présent : une lecture PARTIELLE (compteur > 0 après le
   * marquage) emporte aussi son pont ✦, recalculé sur le curseur qui vient de
   * bouger. Cf. le §« Le pont » de la doc de `broadcastReadStatus`.
   */
  bridgeService?: ReadStatusBridgeBuilder;
}

export interface ReadStatusBroadcastArgs {
  conversationId: string;
  participantId: string;
  /**
   * L'identité telle que l'authentification la porte — `User.id` pour un
   * inscrit, `Participant.id` pour un invité de lien (`middleware/auth.ts`).
   * C'est la clé que la préférence de confidentialité interroge ; le champ du
   * contrat, lui, se dérive plus bas.
   */
  userId: string;
  isAnonymous: boolean;
  type: "read" | "received";
  /**
   * G-5 (#7347) — le lot FIGÉ par CETTE écriture (`applyReceipt`'s `targeted`,
   * le résultat VETTÉ de `vetReportedMessages`), jamais un lot simplement
   * RAPPORTÉ. Sa présence fait émettre UN `read-status:updated` PAR message,
   * dans L'ORDRE fourni — jamais un agrégat qui rétrograderait au silence les
   * messages qui ne sont pas le dernier de la conversation. En son absence,
   * repli LEGACY : un seul résumé agrégé sur le dernier message du fil.
   *
   * **Le champ ne dépend PAS du `type`, et c'est le lot #16961 qui l'a tranché**
   * (il était réservé à `read`, si bien qu'un accusé de REMISE diffusait le
   * résumé du dernier message du fil au lieu de celui qu'il venait
   * d'acquitter).
   *
   * ⚠️ #16961 s'appuyait sur « l'écriture étant, elle, déjà par message », et
   * cette prémisse était FAUSSE : `delivered` appelait bien le service une fois
   * par id, mais sans lui passer de périmètre, si bien que chaque appel figeait
   * la FENÊTRE depuis le curseur — messages POSTÉRIEURS compris. La DIFFUSION
   * que ce lot a corrigée était donc juste, et l'écriture qu'elle décrivait ne
   * l'était pas. Corrigé par #20084, qui remet le périmètre exact au service.
   * La leçon n'est pas « #16961 avait tort » — sa correction tient — mais
   * qu'une correction bâtie sur une prémisse non mesurée laisse la moitié qu'elle
   * n'a pas regardée.
   *
   * Ce qu'il veut dire est donc : **le lot exact que cette écriture a figé**,
   * et le site qui a COMPOSÉ l'écriture est le seul à le savoir. C'est lui qui
   * remplit le champ ; cette unité le croit. D'où la répartition réelle, qui
   * suit la forme de l'ÉCRITURE et non le mot de l'accusé (`markFor`,
   * `routes/conversations/receipts.ts`) :
   *
   * | `type` | ce que l'écriture fige | ce champ |
   * |---|---|---|
   * | `read` | les ids vettés (mode exact) ou la fenêtre | le lot, ou rien |
   * | `delivered` | les ids vettés, un par un | le lot |
   * | `received` **sans** périmètre, et dont l'accusé porte sur le FIL (les 3 portes en ligne) | TOUT le préfixe, en une passe | rien — voir ci-dessous |
   * | `received` **sans** périmètre, mais dont l'accusé porte sur UN message nommé (la remise automatique, #21006) | TOUT le préfixe | **le seul message livré** — voir la troisième case |
   * | `received` **avec** périmètre (le drain, #20084) | l'ensemble EXACT gravé | le lot |
   *
   * `received` garde le repli agrégé **quand son écriture n'est pas par
   * message** : `markMessagesAsReceived(participant, conversation)` — sans
   * `latestMessageId`, sans `options` — avance un curseur sur tout le fil, et
   * servir les seuls ids rapportés décrirait MOINS que ce que l'appel a figé.
   * C'est une décision, pas un reste.
   *
   * **Et la même phrase tranche à l'INVERSE quand l'appelant nomme un
   * périmètre** (#20978). Le drain de reconnexion passe
   * `markMessagesAsReceived(own.id, conversationId, latestMessageId, {
   * messageIds })` depuis #18614 / #20084 : `freezeMessageStatus({ messageIds })`
   * grave l'ensemble EXACT, et le curseur ne suit qu'en index rapide d'un
   * préfixe PROUVÉ. Ce que l'appel a figé est précisément cette liste — donc
   * c'est l'AGRÉGAT qui décrit moins, et il laissait les coches de l'expéditeur
   * bloquées sur tous les messages du lot sauf le dernier.
   *
   * > **Une décision écrite est datée, même quand elle n'est pas dated.**
   * > Celle-ci était juste et motivée ; sa prémisse — « l'écriture de `received`
   * > n'est pas par message » — a été invalidée par un lot qui parlait d'autre
   * > chose (le périmètre d'une ÉCRITURE), sans que personne ne revienne relire
   * > ce qui en DÉPENDAIT. La question à poser à tout lot qui change le
   * > PÉRIMÈTRE d'une écriture : *quelles décisions sur sa DIFFUSION citaient ce
   * > périmètre comme raison ?*
   *
   * **La TROISIÈME case, et elle contredit le motif ci-dessus sans le retourner**
   * (#21006). `MessageHandler.autoDeliverToOnlineRecipients` écrit bien la forme
   * FENÊTRE — donc, à la lettre, « rien ». Mais son repli agrégé
   * (`getLatestMessageSummary`) ne reçoit PAS l'id du message livré : il lit le
   * DERNIER message non supprimé du fil. Deux messages envoyés dans la même
   * fenêtre, et l'accusé du premier nommait le second, si bien que la coche du
   * message livré n'avançait jamais.
   *
   * > **Le motif du repli agrégé est « il décrirait MOINS », et il suppose que
   * > l'agrégat décrit AU MOINS ce que l'appel a figé.** Quand l'agrégat nomme un
   * > message que l'appel n'a pas livré, il ne décrit pas moins : il décrit
   * > **autre chose**, et le choix n'est plus entre deux degrés de précision mais
   * > entre deux SUJETS. Un appelant dont l'accusé porte sur UN message nommé
   * > déclare donc ce message, sciemment plus étroit que son écriture — les plus
   * > anciens du préfixe ayant déjà reçu leur coche par leur propre éventail.
   *
   * Le discriminant n'est donc pas la forme de l'écriture SEULE, mais le couple
   * *(forme de l'écriture, sujet de l'accusé)*. La question à poser à un
   * appelant de `received` : **de quoi mon accusé parle-t-il — du fil, ou d'un
   * message ?**
   *
   * La répartition ne dépend donc toujours PAS du `type` : elle suit la forme
   * de l'écriture, et c'est l'appelant — seul à la connaître — qui la déclare.
   */
  messageIds?: readonly string[];
  /**
   * L'audience VIVANTE de cette conversation, quand l'appelant l'a DÉJÀ lue —
   * absente, cette unité lit la sienne (le cas des trois portes REST et de
   * l'arriéré d'expéditeur, qui n'ont rien en main).
   *
   * Le passage n'est pas une optimisation de confort : le drain de reconnexion
   * (#20978) lit l'audience de TOUTES les conversations qu'il remet en UNE
   * requête, parce que son travail est par LOT. Lui faire relire une audience
   * par conversation échangerait une requête contre K sur le chemin que chaque
   * passage au premier plan emprunte — « avant de conclure qu'une garde
   * coûterait une requête, regarder ce que le site lit déjà » vaut dans ce
   * sens-là aussi.
   *
   * ⚠️ **L'appelant qui le remplit contracte la loi d'audience** : la liste
   * doit être lue sous `PARTICIPATION_VIVANTE`, comme celle d'en dessous.
   * C'est une audience — « qui REÇOIT » — donc la loi la plus ÉTROITE
   * (`CLAUDE.md` § « Une audience de diffusion lit la participation VIVANTE »),
   * et aucun cliquet ne peut le vérifier d'ici : un `where` lu ailleurs n'est
   * pas lisible de ce fichier. Les deux seuls producteurs du dépôt l'épellent.
   */
  participants?: readonly ParticipantRoomTarget[];
  /**
   * L'écriture n'a rien changé (#26650) : les autres ont déjà ces coches, rien ne part vers eux. Restent deux envois.
   * La pastille du lecteur se recale à chaque lecture, qui a pu être écrite sans lui être dite. Et une remise se dit
   * encore au titre du SANG : la remise automatique ne nomme qu'un seul destinataire qui partage ses accusés, si bien
   * que le Sang d'un fantôme n'apprend la remise que par cet accusé-ci.
   */
  unchanged?: boolean;
}

/**
 * Diffuse un `read-status:updated` — l'UNIQUE forme de cette diffusion.
 *
 * Elle a existé en quatre exemplaires, et les quatre ont divergé : c'est ainsi
 * qu'une porte a émis un `Participant.id` là où trois émettaient `null`
 * (cycle 38), qu'une autre a livré l'arriéré de l'acteur à toute la
 * conversation (cycle 41), et que la dernière — `POST /messages/:id/status` —
 * n'a jamais consulté la préférence d'accusés de lecture. Une règle de
 * confidentialité qui tient à trois portes sur quatre n'est pas une règle : il
 * suffit d'entrer par la quatrième.
 *
 * Les trois propriétés que cette unité tient ensemble, et qu'aucune copie ne
 * tenait toutes :
 *
 * 1. **La préférence décide de la DIFFUSION, jamais de la LECTURE.** Le curseur
 *    est avancé par l'appelant avant d'arriver ici ; taire l'accusé ne doit
 *    jamais faire perdre à l'acteur la trace de ce qu'il a lu. D'où le badge
 *    émis sur les DEUX branches.
 *
 * 2. **Deux payloads pour deux audiences.** `summary` décrit la conversation et
 *    part à tout le monde. `lastReadAt` et `unreadCount` décrivent UNE personne
 *    — sa frontière de lecture, son retard sur ce fil — et ne partent qu'à ses
 *    propres appareils. La préférence qui autorise cette diffusion consent à
 *    « j'ai lu ton message », pas à la publication d'un arriéré.
 *
 * 3. **Deux identités, deux rôles.** `actorUserId` est le champ du CONTRAT,
 *    `null` pour un participant anonyme qui n'a pas de ligne `User`.
 *    `personalRoomKey` est la CLÉ DE ROOM, qui vaut `userId ?? participantId` —
 *    un participant sans compte a bien une room personnelle, qu'`AuthHandler`
 *    lui fait rejoindre sous son `Participant.id`. Nuller le champ ne doit
 *    jamais nuller la clé : `ROOMS.user(null)` collerait le badge de tous les
 *    invités.
 *
 * ── Le pont ✦ sur ce chemin (G-123, cycle 63) ───────────────────────────────
 *
 * Le badge que cette unité renvoie aux appareils du lecteur voyage sur
 * `conversation:unread-updated`, dont les deux clients recopient `bridge`
 * INCONDITIONNELLEMENT — `undefined` / `nil` compris. Une forme courte n'y est
 * donc pas un silence, c'est un ORDRE D'EFFACEMENT, et il n'était pas justifié
 * ici : une lecture PARTIELLE (le curseur n'avance que sur le préfixe contigu
 * déjà lu) laisse le compteur au-dessus de zéro, et l'événement annonçait « il
 * te reste N messages » en effaçant du même geste le repère qui dit lesquels.
 *
 * Le carnet du cycle 62 avait rangé ce site en arbitrage de coût — « les 5
 * requêtes de la passe à CHAQUE accusé de lecture ». C'était surcompter, de
 * deux façons :
 *
 *   - le gate à ZÉRO non-lu, que les deux émetteurs frères portent déjà, range
 *     le cas DOMINANT du côté gratuit : lire une conversation la vide, le
 *     compteur retombe à 0, le contrat gelé §3.2 dit qu'un compteur nul n'a pas
 *     de pont — l'effacement y est CORRECT et ne coûte aucune requête ;
 *   - la lecture partielle, elle, paie QUATRE requêtes et non cinq : le curseur
 *     que la passe irait relire est exactement celui que cette fonction vient
 *     de lire pour calculer le compteur qu'elle émet. Il lui est passé
 *     (`cursorsByParticipant`), ce qui a l'avantage second d'être une
 *     GARANTIE de cohérence et pas seulement une économie — le pont et le
 *     compteur du même événement sont calculés sur le même instantané de
 *     curseur, sans fenêtre pour une écriture concurrente entre les deux.
 *
 * La passe part sur les DEUX branches de préférence : la resynchro d'un lecteur
 * avec ses propres appareils n'est pas une divulgation, exactement comme le
 * badge qu'elle qualifie (propriété 1 ci-dessus). Posture d'échec identique à
 * ses trois frères : le pont est un confort, la pastille est le produit.
 */
export async function broadcastReadStatus(
  deps: ReadStatusBroadcastDeps,
  args: ReadStatusBroadcastArgs,
): Promise<void> {
  await turns.runExclusive(`${args.conversationId}:${args.participantId}`, async () => {
    const debt = await sayReadStatus(deps, args).catch((error: unknown) => {
      if (!args.unchanged) oweReceipt(args, "failed");
      throw error;
    });
    if (args.unchanged) return;
    if (debt) oweReceipt(args, debt);
    else receiptSaid(args);
  });
}

/** @returns ce que les autres n'ont pas appris de cet accusé (`owedReceipts`), ou `null` s'ils savent tout. */
async function sayReadStatus(
  deps: ReadStatusBroadcastDeps,
  args: ReadStatusBroadcastArgs,
): Promise<ReceiptDebt | null> {
  const {
    io,
    prisma,
    readStatusService,
    privacyPreferencesService,
    bridgeService,
  } = deps;
  // #18910 — le curseur de lecture vient d'être écrit : la pastille de l'iPhone se recompte sur lui, qu'une
  // notification ait été marquée ou non (lecture progressive, messages arrivés sans notification).
  if (args.type === "read" && !args.isAnonymous)
    getSharedNotificationService()?.noteReadCursorMoved(args.userId);
  if (!io) return "failed";

  const actorUserId = args.isAnonymous ? null : args.userId;
  const personalRoomKey = actorUserId ?? args.participantId;

  // La préférence et l'arriéré de l'acteur ne dépendent pas l'un de l'autre :
  // les attendre en série ajoutait un aller-retour au chemin chaud pour rien.
  // L'arriéré ne se lit QUE sur un `read` — un `received` n'avance aucun
  // curseur, et les deux champs seraient alors une donnée qu'aucun client
  // n'applique.
  const [shouldShowReadReceipts, actorRead] = await Promise.all([
    privacyPreferencesService.shouldShowReadReceipts(
      args.userId,
      args.isAnonymous,
    ),
    args.type === "read"
      ? Promise.all([
          prisma.conversationReadCursor.findUnique({
            where: {
              conversation_participant_cursor: {
                participantId: args.participantId,
                conversationId: args.conversationId,
              },
            },
            // `lastReadMessageCreatedAt` ne voyage PAS sur le contrat de
            // l'événement (`lastReadAt` seul y figure) : il sert au pont
            // ci-dessous, qui se borne sur la position CHRONOLOGIQUE du curseur
            // et non sur l'horloge murale. Le lire ici épargne à la passe de
            // rejouer cette requête, et l'ancre sur le MÊME instantané que le
            // compteur émis à côté.
            select: READ_FLOOR_SELECT,
          }),
          // La MESURE, pas la projection (#20825) : `getUnreadCount` fail-open
          // à zéro sur un accroc base ET quand le participant n'est pas
          // résoluble, et un zéro de repli affirmerait ici « tu as tout lu,
          // lâche ton pont » — sur le chemin même dont le doc-comment ci-dessous
          // dit que l'inverse est tout l'objet (une lecture exacte-partielle
          // laisse légitimement des non-lus).
          readStatusService.measureUnreadCount(
            args.participantId,
            args.conversationId,
          ),
        ]).then(([cursor, measured]) => ({
          // Ce qui voyage : la frontière de lecture et l'arriéré, rien d'autre.
          // La ligne de curseur reste À CÔTÉ, jamais dans cet objet — il est
          // étalé tel quel dans le payload de l'acteur, et tout champ qu'on y
          // ajoute part sur le fil.
          sync: {
            lastReadAt: cursor?.lastReadAt ?? null,
            unreadCount: measured.count,
          },
          /** Le verdict de la mesure — À CÔTÉ de `sync`, donc jamais sur le fil. */
          unreadProven: measured.complete,
          cursorRow: cursor
            ? {
                lastReadAt: cursor.lastReadAt ?? null,
                lastReadMessageCreatedAt:
                  cursor.lastReadMessageCreatedAt ?? null,
              }
            : null,
        }))
      : Promise.resolve(undefined),
  ]);

  /**
   * L'arriéré de l'acteur — **seulement s'il est PROUVÉ** (#20825).
   *
   * Cette ligne garde DEUX canaux à la fois, et c'est le constat le plus
   * coûteux de l'audit adversarial du lot : la première rédaction gardait
   * `conversation:unread-updated` et laissait partir, quinze lignes plus bas,
   * vers la MÊME room, la copie de l'acteur de `read-status:updated` — dont le
   * `{ ...actorReadSync }` porte exactement le même `unreadCount`. iOS l'y
   * applique par DEUX puits, dont celui qui recalcule la pastille d'icône
   * d'app, et sa garde (`lastReadAt` ET `unreadCount` présents) est REMPLIE
   * dans le cas non prouvé : les deux promesses sont indépendantes, le curseur
   * est lu, seul le comptage est tombé.
   *
   * > **Une protection de VALEUR se mesure sur tout ce que la charge
   * > TRANSPORTE** (leçon 275). Le lot avait lu le doc-comment de `sync` et
   * > rangé son verdict À CÔTÉ pour ne rien ajouter sur le fil ; il n'avait pas
   * > posé la question suivante — *la valeur qui est DÉJÀ dans `sync` est-elle
   * > encore vraie ?*
   *
   * La paire voyage ENSEMBLE ou pas du tout : iOS la garde conjointement, donc
   * retirer les deux fait ignorer le reçu plutôt que d'appliquer un zéro faux.
   * Et l'acteur n'est alors plus EXCLU de l'éventail des pairs (`exceptRooms`
   * suit la même valeur) : il reçoit la version de pair du dernier message du lot.
   */
  const actorReadSync = actorRead?.unreadProven ? actorRead.sync : undefined;

  /**
   * Le pont ✦ de CETTE conversation pour CE lecteur — rendu comme le CHAMP
   * DÉCLARÉ du contrat (cycle 63), jamais comme un `ConversationBridge |
   * undefined` : cet optionnel-là confondait « il n'y a pas de pont » et « je
   * n'ai pas calculé », et les deux clients recopient ce champ autoritairement.
   *
   * Trois gardes de coût, dans l'ordre où elles éliminent — et chacune déclare
   * ce qu'elle SAIT :
   *   1. pas de constructeur ⇒ on ne sait rien, donc `bridgeNotComputed()` :
   *      le client garde le pont qu'il a. C'est le comportement d'avant G-123,
   *      enfin exprimé comme un silence plutôt que comme un effacement ;
   *   2. compteur à ZÉRO ⇒ aucune requête, et pourtant un fait CONNU. C'est le
   *      cas dominant (lire une conversation la vide) et l'effacement y est
   *      correct — contrat gelé §3.2 : un compteur nul n'a pas de pont. On
   *      l'AFFIRME (`bridgeComputed(undefined)` ⇒ `null`) ;
   *   3. la passe TOMBE ⇒ `bridgeNotComputed()`. C'est la moitié que le
   *      recalcul seul ne pouvait pas exprimer : rendre `undefined` ici
   *      effaçait le pont en cache sur la foi d'un incident, et démentait la
   *      posture best-effort que les quatre émetteurs revendiquent.
   *
   * Le curseur n'est PAS relu : celui que la passe irait chercher est celui que
   * `actorRead` vient de lire. La map est donc TOUJOURS fournie, y compris VIDE
   * quand il n'existe aucune ligne de curseur — c'est la convention du service
   * (`participantIds.filter(id => map.has(id))`), et elle dit la vérité :
   * « les curseurs sont lus, ce participant n'en a pas ». L'omettre relancerait
   * la requête pour rien, et y mettre une entrée `{null, null}` dirait « lu, et
   * vide » là où il n'y a rien — dans les deux cas la passe retombe sur
   * `joinedAt`, mais seule la map vide le fait sans repayer la lecture.
   */
  const buildActorBridge = async (): Promise<{
    readonly bridge?: ConversationBridge | null;
  }> => {
    // Ne pas AVOIR de constructeur, c'est ne rien savoir — donc ne rien dire.
    if (!bridgeService || !actorRead) return bridgeNotComputed();
    // Un compteur nul MESURÉ est un FAIT connu sans requête (contrat gelé
    // §3.2) : le lecteur a tout lu, son pont doit tomber. On l'affirme.
    //
    // Un zéro NON PROUVÉ, lui, est le repli d'affichage d'une lecture tombée
    // (#20825) : il ne dit rien, et le confondre avec le fait ci-dessus faisait
    // de l'accroc base un ordre d'effacement. L'émission entière se tait alors
    // (cf. `emitUnreadUpdate`) ; cette garde-ci reste pour que la passe ne
    // coûte rien sur ce chemin.
    if (!actorRead.unreadProven) return bridgeNotComputed();
    if (actorRead.sync.unreadCount <= 0) return bridgeComputed(undefined);
    try {
      const bridges = await bridgeService.buildBridgeData({
        viewerId: personalRoomKey,
        candidates: [
          {
            conversationId: args.conversationId,
            unreadCount: actorRead.sync.unreadCount,
          },
        ],
        cursorsByParticipant: new Map(
          actorRead.cursorRow
            ? [[args.participantId, actorRead.cursorRow]]
            : [],
        ),
      });
      return bridgeComputed(bridges.get(args.conversationId)?.bridge);
    } catch {
      // Best-effort, même posture que les trois émetteurs frères : le pont est
      // un confort, la pastille est le produit. Et depuis le cycle 63, un
      // incident de passe ne détruit plus le pont déjà en cache : on se tait.
      return bridgeNotComputed();
    }
  };

  // Lancée ICI, pas au moment d'émettre : les trois appelants REST attendent
  // cette fonction avant de répondre, et l'éventail des pairs ci-dessous lit le
  // résumé et les participants. Démarrer la passe maintenant la fait recouvrir
  // ces deux lectures — sur la branche où l'accusé part, le pont ne coûte donc
  // AUCUN temps d'attente supplémentaire à la réponse. Le `.catch` est la garde
  // du SITE d'appel, disjointe de celle du callee (§ Critical Gotchas, `void
  // p`) : la promesse peut n'être jamais attendue (aucun `read`), et un rejet
  // sans écouteur tue le process sous Node 22.
  const actorBridgePromise = buildActorBridge().catch(() =>
    bridgeNotComputed(),
  );

  // Un arriéré non prouvé ne vide RIEN : ni la pastille (`actorReadSync` est
  // absent, donc `emitUnreadUpdate` se tait), ni le pont (`buildActorBridge`
  // rend `bridgeNotComputed`), ni la copie de l'acteur de `read-status:updated`
  // (même valeur). Le journal est ici, une fois, plutôt qu'à chacun des trois.
  if (actorRead && !actorRead.unreadProven) {
    logger.warn(
      "actor backlog unproven — badge, bridge and actor receipt withheld",
      {
        conversationId: args.conversationId,
      },
    );
  }

  // Synchro interne, pas une divulgation : le badge se recale sur les appareils
  // de l'acteur quelle que soit sa préférence — et le pont qui le qualifie part
  // avec lui, sur les DEUX branches. L'arriéré RÉEL, jamais un zéro écrit en
  // dur — une lecture exacte ou partielle n'avance le curseur que sur le
  // préfixe contigu déjà lu, donc des messages peuvent légitimement rester non
  // lus, et un zéro viderait à tort le badge sur TOUS ses appareils.
  //
  // Le champ `bridge` DÉCLARE lequel des trois états il porte (cycle 63) : un
  // pont recalculé, un `null` qui affirme qu'il n'y en a pas, ou RIEN quand la
  // passe n'a pas tourné. Ce dernier cas — pas de constructeur, ou passe tombée
  // — était jusqu'ici indistinguable du deuxième, et effaçait donc le pont que
  // le lecteur avait en cache sur la foi d'un incident.
  const emitUnreadUpdate = async () => {
    if (!actorReadSync) return;
    const bridgeField = await actorBridgePromise;
    io.to(ROOMS.user(personalRoomKey)).emit(
      SERVER_EVENTS.CONVERSATION_UNREAD_UPDATED,
      {
        conversationId: args.conversationId,
        unreadCount: actorReadSync.unreadCount,
        ...bridgeField,
      },
    );
  };

  if ((args.unchanged && args.type === "read") || (!shouldShowReadReceipts && !actorUserId)) {
    await emitUnreadUpdate();
    return "withheld";
  }

  // L'audience que l'appelant a déjà lue, ou la nôtre — même loi dans les
  // deux cas (cf. le doc-comment d'`args.participants`).
  // Une audience FOURNIE mais VIDE est un silence, pas une audience : avec
  // `??`, un `[]` supprimait la lecture de secours et réduisait l'éventail à
  // la seule room de conversation (#20978, audit adversarial). On teste donc
  // le CONTENU, pas la présence de la clé.
  const loadAudience = () =>
    (args.participants?.length ? Promise.resolve(args.participants) : undefined) ??
    prisma.participant.findMany({
      where: {
        conversationId: args.conversationId,
        ...PARTICIPATION_VIVANTE,
      },
      // `id` NOMME la room personnelle d'un participant sans ligne `User` —
      // sans lui, l'identité de repli n'est pas ignorée, elle n'est jamais lue.
      select: { id: true, userId: true },
    });

  // Le Sang n'est pas un fantôme (#25217) : l'accusé d'un acteur qui tait sa
  // trace part quand même vers ses Sangs, dans leur seule room personnelle.
  const noReaders: Awaited<ReturnType<typeof loadAudience>> = [];
  const noBonds: readonly string[] = [];
  const ghostAudience = shouldShowReadReceipts
    ? null
    : await Promise.resolve()
        .then(loadAudience)
        .then((readers) =>
          bloodBondedReaders(privacyPreferencesService, actorUserId, readers, true).then((bonded) => ({ readers, bonded })),
        )
        .catch((error: unknown) => {
          logger.warn('ghost receipt audience unreadable — receipt withheld', { error });
          return { readers: noReaders, bonded: noBonds };
        });
  if (ghostAudience && ghostAudience.bonded.length === 0) {
    await emitUnreadUpdate();
    return "withheld";
  }

  // G-5 (#7347) — le lot EXACT gouverne la forme : présent (et non vide), avec
  // un collaborateur qui sait le résoudre par message, il fait rendre UN résumé
  // PAR messageId, dans l'ordre fourni. Sinon, repli LEGACY — le comportement
  // d'avant ce lot, intact : un seul résumé agrégé sur le dernier message de la
  // conversation.
  //
  // #16961 — la condition ne regarde PLUS `args.type`. Elle le faisait, et
  // c'était un report (écrit dans le doc-comment du champ, donc incapable de
  // rougir) qui coûtait au seul chemin produisant ces accusés : l'extension de
  // notification iOS, qui poste un reçu `delivered` PAR push. Le TYPE ne dit
  // pas ce que l'écriture a figé — seul l'appelant le sait, et c'est ce qu'il
  // déclare en remplissant ou non ce champ.
  //
  // Le PLAFOND est la seconde condition, et il déclare la même chose que la
  // première : « ce lot n'est pas exploitable comme lot ». Cf.
  // `PER_MESSAGE_FANOUT_MAX`.
  const declaredLot =
    args.messageIds && args.messageIds.length > 0 ? args.messageIds : null;
  if (declaredLot && declaredLot.length > PER_MESSAGE_FANOUT_MAX) {
    logger.warn(
      "declared lot over the per-message fan-out cap — aggregate fallback",
      {
        conversationId: args.conversationId,
        type: args.type,
        declared: declaredLot.length,
        cap: PER_MESSAGE_FANOUT_MAX,
      },
    );
  }
  const exactMessageIds =
    declaredLot && declaredLot.length <= PER_MESSAGE_FANOUT_MAX
      ? declaredLot
      : null;

  const latestSummary = (viewer?: ReadStatusSummaryViewer) =>
    viewer
      ? readStatusService.getLatestMessageSummary(args.conversationId, viewer)
      : readStatusService.getLatestMessageSummary(args.conversationId);
  const buildSummaries = async (viewer?: ReadStatusSummaryViewer): Promise<readonly ReadStatusSummary[]> => {
    const readStatuses = readStatusService.getConversationReadStatuses?.bind(readStatusService);
    if (!exactMessageIds || !readStatuses) {
      return [await latestSummary(viewer)];
    }
    // #16961 — la résolution par message a TROIS issues, pas deux, et seule la
    // deuxième a le droit de faire taire la diffusion.
    //
    // | issue | ce qu'elle prouve | verdict |
    // |---|---|---|
    // | carte NON vide | l'état de ces messages | un résumé par message |
    // | carte INCOMPLÈTE | l'état des messages rendus | les rendus seulement |
    // | carte VIDE, ou lecture qui LÈVE | **rien** | repli agrégé |
    //
    // La troisième est `unknown` (cycle 127), pas « ces messages n'ont pas de
    // résumé » : `getConversationReadStatuses` journalise et RELÈVE sur une
    // panne de lecture, et rend une carte vide quand la conversation ne porte
    // aucun des ids. Dans les deux cas la boucle ci-dessous n'émettait AUCUN
    // événement — la levée remontait jusqu'au `try` best-effort de l'appelant,
    // qui la journalise et passe. L'expéditeur n'apprenait donc RIEN, là où le
    // repli agrégé lui aurait au moins servi l'état du fil. Sur un verdict de
    // LIVRAISON, l'absence de preuve échoue OUVERT : on retombe sur l'agrégat
    // plutôt que de se taire.
    //
    // Cette issue existait AVANT ce lot, sur `read`, depuis G-5 — elle n'y
    // avait simplement aucun témoin. Elle est fermée pour les deux.
    const perMessage = await (viewer
      ? readStatuses(args.conversationId, [...exactMessageIds], null, viewer)
      : readStatuses(args.conversationId, [...exactMessageIds], null)
    ).catch((error: unknown) => {
        logger.warn(
          "per-message read statuses unavailable — aggregate fallback",
          {
            conversationId: args.conversationId,
            error,
          },
        );
        return new Map<string, never>();
      });
    if (perMessage.size === 0) {
      return [await latestSummary(viewer)];
    }
    // Un message que le moteur ne rend pas (supprimé entre le gel et la
    // diffusion) n'a pas de résumé : lui inventer des compteurs à zéro ferait
    // régresser ses coches chez l'expéditeur.
    return exactMessageIds.flatMap((messageId) => {
      const row = perMessage.get(messageId);
      if (!row) return [];
      return [
        {
          messageId,
          totalMembers: row.totalMembers,
          deliveredCount: row.receivedCount,
          readCount: row.readCount,
          readByAllAt: row.readByAllAt,
        },
      ];
    });
  };

  const noSummaries: readonly ReadStatusSummary[] = [];
  const [summaries, activeParticipants] = await Promise.all([
    ghostAudience || args.unchanged ? noSummaries : buildSummaries(),
    ghostAudience ? ghostAudience.readers : loadAudience(),
  ]);

  const withheldBySettings = ghostAudience
    ? []
    : await withheldReaderRooms(
        privacyPreferencesService,
        activeParticipants,
        args.type === "read" ? "read" : "delivery",
        actorUserId,
      );
  // Le Sang n'est pas un fantôme (#25217) : un lecteur servi AU TITRE DU SANG
  // (Sang d'un acteur fantôme, ou lecteur fantôme lié à l'acteur) reçoit le
  // résumé calculé POUR LUI — celui que REST lui sert —, jamais la copie
  // d'éventail, qui ne compte pas les sujets qui retiennent.
  // Un lecteur qui tait sa seule LECTURE en fait partie : sa copie masquée
  // ferait régresser la lecture de son Sang, que REST lui compte.
  const masking =
    args.type === "read" || ghostAudience
      ? []
      : await readMaskedRooms(privacyPreferencesService, activeParticipants, withheldBySettings);
  const restricted = [...withheldBySettings, ...masking];
  const bloodReaders =
    ghostAudience?.bonded ??
    (
      await bloodBondedReaders(privacyPreferencesService, actorUserId, activeParticipants, restricted.length > 0)
    ).filter((userId) => restricted.includes(ROOMS.user(userId)));
  const bloodRooms = bloodReaders.map((userId) => ROOMS.user(userId));
  const readersWithheld = withheldBySettings.filter((room) => !bloodRooms.includes(room));
  const readMasked = masking.filter((room) => !bloodRooms.includes(room));
  const receiptOf = (summary: ReadStatusSummary): ReadStatusUpdatedEventData => ({
    conversationId: args.conversationId,
    participantId: args.participantId,
    userId: actorUserId,
    type: args.type,
    updatedAt: new Date(),
    summary,
  });

  // Un `read-status:updated` PAR résumé — un seul tour de boucle sur le repli
  // legacy (`summaries.length === 1`), autant que de messages figés en mode
  // exact. Les DEUX audiences (à qui l'accusé sert, room personnelle de l'acteur)
  // sont servies pour CHAQUE résumé — jamais un agrégat qui rétrograderait au
  // silence les messages qui ne sont pas le dernier de la conversation.
  // #26042 — l'accusé d'un message ne nomme pas ce message à qui l'a masqué.
  // #26475 — l'accusé d'un message sert à son auteur ; le dernier du lot va à tous.
  const lotIds = summaries.flatMap((summary) => (summary.messageId ? [summary.messageId] : []));
  const [maskedBy, authorOf] = await Promise.all([
    maskedReadersByMessage(prisma, summaries.map((summary) => summary.messageId)),
    authorsOfLot({ prisma, conversationId: args.conversationId, participants: activeParticipants, messageIds: lotIds }),
  ]);

  let isIncomplete = false;
  for (const summary of summaries) {
    const unaware = [...(maskedBy.get(summary.messageId) ?? [])].map((userId) => ROOMS.user(userId));
    // Chaque résumé est ISOLÉ (#20978, audit adversarial). Avant le mode par
    // message il n'y avait qu'un accusé à perdre quand l'adaptateur levait ;
    // désormais une levée sur le premier privait les N−1 suivants du leur, pour
    // la MÊME conversation. C'est le correctif qui a créé ce rayon d'explosion,
    // donc c'est à lui de le borner — et c'est mot pour mot la doctrine que le
    // drain écrit chez lui (« so one corrupt entry can never poison a whole
    // drain/peek »), que son témoin exerce une couche plus haut, et que cette
    // boucle ne tenait pas.
    //
    // La posture est celle de toute cette unité : l'accusé est best-effort, la
    // frontière de lecture est écrite avant d'arriver ici. Un résumé perdu se
    // rattrape à l'ouverture du fil ; les N−1 suivants perdus par ricochet,
    // non — c'est exactement l'arriéré que ce chemin existe pour remonter.
    try {
      // Ce que TOUTE la conversation peut savoir : qui a lu, et où en est le
      // résumé des coches. Rien qui décrive l'arriéré personnel de l'acteur.
      const peerPayload = receiptOf(summary);

      // L'acteur n'est retiré de l'éventail que lorsqu'il a une version à lui à
      // recevoir : sur un `received`, les deux payloads seraient identiques. Retirer sa room
      // personnelle de la chaîne ne suffirait pas — la room de conversation le
      // tient dès qu'il a le fil ouvert, et il recevrait alors les DEUX copies
      // du seul événement où elles diffèrent.
      const emitToRooms = (rooms: readonly string[], payload: ReadStatusUpdatedEventData) => {
        if (rooms.length === 0) return;
        io.to([...rooms]).emit(SERVER_EVENTS.READ_STATUS_UPDATED, payload);
      };
      const masked = { ...peerPayload, summary: withoutReadCounters(summary) };

      const exceptRooms = [
        ...(actorReadSync ? [ROOMS.user(personalRoomKey)] : []),
        ...readersWithheld,
        ...readMasked,
        ...bloodRooms,
        ...unaware,
      ];
      const only = summary.messageId && summary.messageId !== lotIds.at(-1) ? authorOf?.(summary.messageId) : undefined;

      if (only) {
        emitToRooms(only.filter((room) => !exceptRooms.includes(room)), peerPayload);
      } else {
        emitToConversationParticipants({
          io,
          conversationId: args.conversationId,
          participants: activeParticipants,
          event: SERVER_EVENTS.READ_STATUS_UPDATED,
          payload: peerPayload,
          exceptRooms,
        });
      }

      emitToRooms(readMasked.filter((room) => !unaware.includes(room) && (!only || only.includes(room))), masked);

      // La version de l'acteur, dans sa seule room personnelle — celle que
      // toutes ses sessions ont rejointe à l'authentification, compte ou pas.
      if (actorReadSync) {
        const actorPayload: ReadStatusUpdatedEventData = {
          ...peerPayload,
          ...actorReadSync,
        };
        io.to(ROOMS.user(personalRoomKey)).emit(
          SERVER_EVENTS.READ_STATUS_UPDATED,
          actorPayload,
        );
      }
    } catch (error) {
      isIncomplete = true;
      logger.warn(
        "read-status receipt emit failed for one summary — the others still go",
        {
          conversationId: args.conversationId,
          messageId: summary.messageId,
          error,
        },
      );
    }
  }

  // Un résumé PAR lecteur du Sang, une lecture chacun, seulement quand
  // quelqu'un retient. Illisible pour ce lecteur ⇒ rien ne part vers lui.
  await Promise.all(
    bloodReaders.map(async (viewerUserId) => {
      const own = await buildSummaries({ viewerUserId }).catch((error: unknown) => {
        isIncomplete = true;
        logger.warn("blood reader summary unreadable — nothing sent to this reader", {
          conversationId: args.conversationId,
          error,
        });
        return noSummaries;
      });
      own.forEach((summary) => {
        try {
          io.to(ROOMS.user(viewerUserId)).emit(SERVER_EVENTS.READ_STATUS_UPDATED, receiptOf(summary));
        } catch (error) {
          isIncomplete = true;
          logger.warn("blood reader receipt emit failed for one summary", {
            conversationId: args.conversationId,
            messageId: summary.messageId,
            error,
          });
        }
      });
    }),
  );

  await emitUnreadUpdate();
  if (ghostAudience) return "withheld";
  return isIncomplete ? "failed" : null;
}
