/**
 * LA CAPTURE D'UN CONTENU QUI DISPARAÎT, ANNONCÉE À LA CONVERSATION (#9617).
 *
 * Décision porteur du 2026-10-07 :
 *  - vue unique : capture et enregistrement rendent du NOIR ; toute tentative
 *    s'annonce à toute la conversation (« X a tenté de capturer un message à
 *    vue unique — impossible ») ;
 *  - éphémère (flamme à durée, flamme après lecture, copie transférée) : la
 *    capture n'est pas noircie, elle s'annonce (« X a capturé l'éphémère du
 *    dd/mm/YYYY à HH:MM », heure d'ENVOI, rendue chez chaque lecteur) ;
 *  - enregistrement et recopie d'écran : même traitement.
 *
 * Le client DÉCLARE les messages visibles au moment de la capture ; la
 * passerelle JUGE chacun, et n'écrit un avis que pour celui qui passe TOUTES
 * les bornes ci-dessous. Les autres sont absents de l'accusé, sans motif.
 *
 * | borne | loi | refus |
 * |---|---|---|
 * | l'acteur est un participant actif, non banni, de la conversation | `participant` | `not-a-participant` |
 * | la conversation existe et n'est pas close | `isConversationClosed` | `conversation-closed` |
 * | budget de déclarations par acteur et conversation | `SOCKET_RATE_LIMITS.MESSAGE_CAPTURE` | `rate-limited` |
 * | le message est de CETTE conversation | `where` | ignoré |
 * | ce n'est pas le sien — capturer son propre contenu n'annonce rien | `senderId` | ignoré |
 * | ce n'est pas un message système — un avis n'est pas un contenu | `messageType` | ignoré |
 * | la loi de sortie dit `announced` (flamme) ou `blocked` (vue unique), source prouvée | `contentExitLawOfSource` + `captureNoticeOutcomeOf` | ignoré |
 * | l'acteur a le droit de le lire | `readerMayReadMessages` (une fois pour la déclaration), masquage illisible ⇒ refus | ignoré |
 * | il l'a VU, récemment | {@link wasOnActorScreen} | ignoré |
 * | jamais annoncé pour (acteur, message, sorte de capture) | {@link captureOnceKey} | compté, rien d'écrit |
 * | au plus {@link MAX_NOTICES_PER_REPORT} avis par déclaration | boucle | le reste ignoré |
 * | au plus `MESSAGE_CAPTURE_NOTICES_HOURLY` avis par heure, acteur et conversation | limiteur | le reste ignoré |
 *
 * ─── « IL L'A VU », PAS « IL L'A ENCORE » ────────────────────────────────────
 *
 * `contentStillVisibleToReader` répond « disparu » pour une vue unique déjà
 * ouverte ou une flamme après lecture consommée — exactement les captures à
 * annoncer, puisque l'événement arrive juste après l'affichage. La question
 * juste se lit sur SA ligne `MessageStatusEntry`, et seul un affichage ATTESTÉ
 * compte (une remise n'est pas un affichage, audit A5) :
 *
 *  - éphémère : LU (`readAt`, gelé à la première lecture) depuis au plus
 *    {@link CAPTURE_AFTER_DISPLAY_MAX_MS}, et, s'il a une fin d'affichage
 *    (`ephemeralExpiresAt`, sinon `Message.expiresAt`), celle-ci passée depuis
 *    au plus {@link CAPTURE_REPORT_GRACE_MS} ;
 *  - vue unique : ouverte PAR lui (`viewedOnceAt`) depuis au plus
 *    {@link VIEW_ONCE_CAPTURE_WINDOW_MS}.
 *
 * Les deux heures sont écrites UNE fois : la fenêtre annonçable d'un message
 * pour un acteur est donc bornée, et la clé « déjà annoncé » n'a pas à lui
 * survivre ({@link CAPTURE_ONCE_TTL_SECONDS}).
 *
 * ─── UN FAIT DE SERVICE (#9628) ─────────────────────────────────────────────
 *
 * L'avis n'est pas un message de l'acteur : la police d'écriture de la
 * conversation (`conversationWriteAdmission` — canal d'annonces,
 * `canSendMessages`, mode lent, fenêtre des nouveaux venus) ne le juge pas, et
 * il ne compte pas dans la cadence de l'acteur (le mode lent ne lit que
 * `messageSource: 'user'`). Restent les bornes ci-dessus : conversation close,
 * participant actif et non banni, plafonds.
 *
 * ─── CE QUI PART (#9629, #9630) ─────────────────────────────────────────────
 *
 * Un message système (`postSystemNotice`) qui MEURT — `captureNoticeExpiresAt`,
 * détruit par le balayage des éphémères — et qui est SILENCIEUX : il n'avance
 * pas l'horloge du fil. Il est remis à son AUDIENCE seulement
 * (`captureNoticeAudience` : les lecteurs du message capturé, celui qui capture
 * et l'auteur ; en canal d'annonces, les modérateurs à la place des lecteurs),
 * et ne fait monter le non-lu que chez l'auteur du message capturé. Aucune
 * notification push. Sa métadonnée (`captureNoticeMetadata`) ne porte AUCUN
 * contenu du message capturé.
 */
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import type { ContentCaptureBody, ContentCaptureKind } from '@meeshy/shared/types/content-capture';
import {
  captureNoticeFallbackText,
  captureNoticeMetadata,
  captureNoticeOutcomeOf,
  parseCaptureNotice,
  type CaptureNoticeActor,
  type CapturedNature,
} from '@meeshy/shared/utils/capture-notice';
import { contentExitLawOfSource, type ContentExitProjection } from '@meeshy/shared/utils/content-exit-law';

import { spendCaptureDeclarationBudget } from '../../socketio/utils/capture-budget';
import { enhancedLogger } from '../../utils/logger-enhanced';
import { unsetOrNull } from '../../utils/prisma-unset';
import { SOCKET_RATE_LIMITS, type RateLimitConfig, type RateLimitSpend } from '../../utils/socket-rate-limiter';
import { postSystemNoticeWithOutcome } from '../conversations/conversationNotice';
import type { HistoryReader } from '../historyFloor';
import { captureNoticeAudience, captureNoticeExpiresAt, type CaptureNoticeRecipient } from './captureNoticeVisibility';
import { isConversationClosed } from './conversationWriteAdmission';
import { readerMayReadMessages, type ReadableMessageRow } from './messageReadAccess';

const logger = enhancedLogger.child({ module: 'ContentCaptureNotices' });

/** Après la fin de l'affichage d'un éphémère, l'annonce est encore reçue pendant ce délai. */
export const CAPTURE_REPORT_GRACE_MS = 5 * 60_000;
/** Borne absolue depuis la lecture d'un éphémère, qu'il ait une échéance ou non. */
export const CAPTURE_AFTER_DISPLAY_MAX_MS = 24 * 60 * 60_000;
/** Une vue unique ouverte s'annonce encore pendant ce délai après son ouverture. */
export const VIEW_ONCE_CAPTURE_WINDOW_MS = 15 * 60_000;
/** Au-delà de la fenêtre annonçable la plus longue, avec une journée de marge. */
export const CAPTURE_ONCE_TTL_SECONDS = (CAPTURE_AFTER_DISPLAY_MAX_MS + CAPTURE_REPORT_GRACE_MS) / 1000 + 24 * 60 * 60;
/** Avis écrits au plus par déclaration. */
export const MAX_NOTICES_PER_REPORT = 10;

export type CaptureDedupStore = {
  setnx(key: string, value: string, ttlSeconds?: number): Promise<boolean>;
  del(key: string): Promise<void>;
  /** #18830 — l'identifiant de l'avis déjà écrit, pour y compter les captures suivantes. */
  get(key: string): Promise<string | null>;
  set(key: string, value: string, ttlSeconds?: number): Promise<void>;
};

/**
 * Les deux budgets de ce fichier passent par ce port, et ils ne l'emploient pas
 * pareil — c'est la distinction que #23402 a eu à poser. **Le compte n'est pas
 * deux budgets mais TROIS sites de débit**, et le premier jet de ce tableau
 * s'est trompé précisément là : il disait du budget horaire « déjà vérifié
 * APRÈS la garde : il n'a rien à rendre », ce qui est vrai de `noticeOne` et
 * **faux de `tallyOnExistingNotice`**, son autre site. Une phrase pour deux
 * sites : la leçon 261 (une énumération porte DEUX affirmations), commise dans
 * le lot qui l'invoquait.
 *
 * | site de débit | budget | portée du rendu | pourquoi |
 * |---|---|---|---|
 * | `recordContentCapture` | `MESSAGE_CAPTURE` (6/min) | la DÉCLARATION, sous allocation | débité AVANT la garde de déduplication : à rendre sur un rejeu, et borné parce que c'est lui qui paie les LECTURES |
 * | `noticeOne` | `…_NOTICES_HOURLY` (30/h) | le MESSAGE, sans allocation | débité APRÈS le `setnx` ; la branche admise écrit, et un échec de base rend son jeton (#23406) |
 * | `tallyOnExistingNotice` | `…_NOTICES_HOURLY` (30/h) | le MESSAGE, sans allocation | débité AVANT la garde du no-op, par un ordre que #18830 exige : rendu SUR PLACE depuis #23409 |
 *
 * **DEUX PORTÉES DE RENDU, ET UNE SEULE ALLOCATION.** Le seau de la DÉCLARATION
 * est ce qui paie les lectures d'un rejeu, donc son rendu est borné par une
 * allocation (`MESSAGE_CAPTURE_REPLAY`) : sans elle, un rejeu deviendrait une
 * lecture de base gratuite et sans plafond. Le seau HORAIRE borne les
 * ÉCRITURES — un avis écrit, ou un compte réécrit, GARDE son jeton — donc son
 * rendu n'ouvre aucune lecture et n'a besoin d'aucune allocation : les trente
 * avis par heure tiennent quoi qu'on rende.
 *
 * C'est ce qui a permis de retirer la portée DÉCLARATION du jeton horaire, que
 * #23402 avait choisie pour qu'UNE question décide de tout. Elle produisait deux
 * symptômes (#23409), dont un qui perd un avis : en déclaration MIXTE le jeton
 * du no-op était jeté parce qu'un VOISIN avait écrit, et à seau presque plein un
 * seul rejeu ÉPINGLAIT le plafond — fermant la capture suivante, neuve et
 * légitime, donc privant la victime de la seule annonce qu'elle reçoit (#9617).
 *
 * Le port reste STRUCTUREL et NOMMÉ (régime gelé par
 * `__tests__/security/socket-limiter-dependency-port-ratchet.test.ts`) : ses
 * suites pilotent le refus, ce que la classe nominale interdirait. Une
 * intersection `CaptureRateLimiter & {…}` serait classée `indécidable` par ce
 * cliquet, et un `Partial<…>` serait un paramètre dont l'absence désactive le
 * rendu en silence — les deux sont donc exclus par construction.
 */
export type CaptureRateLimiter = {
  checkLimit(key: string, config: RateLimitConfig): Promise<boolean>;
  spend(key: string, config: RateLimitConfig): Promise<RateLimitSpend>;
  giveBack(key: string, config: RateLimitConfig, spent: RateLimitSpend): Promise<void>;
};

/** Un avis écrit, et à qui le porter : `message:new` aux destinataires, le non-lu aux seuls `unreadRecipients`. */
export type CaptureNoticeDelivery = {
  readonly message: unknown;
  readonly conversationId: string;
  readonly recipients: readonly CaptureNoticeRecipient[];
  readonly unreadRecipients: readonly CaptureNoticeRecipient[];
};

export type CaptureNoticeDeliver = (delivery: CaptureNoticeDelivery) => Promise<void>;

export type ContentCaptureDeps = {
  readonly prisma: PrismaClient;
  readonly dedup: CaptureDedupStore;
  readonly limiter: CaptureRateLimiter;
  /** Absent : l'avis reste persisté, servi filtré par les pages et `/sync`. */
  readonly deliver?: CaptureNoticeDeliver;
  readonly mayRead?: typeof readerMayReadMessages;
  readonly now?: () => Date;
};

export type ContentCaptureInput = {
  readonly conversationId: string;
  /** `Participant.id` de l'appelant, résolu par le transport. */
  readonly actorParticipantId: string;
  readonly report: ContentCaptureBody;
};

export type ContentCaptureOutcome =
  | { readonly kind: 'recorded'; readonly noticedMessageIds: readonly string[] }
  | { readonly kind: 'not-a-participant' }
  | { readonly kind: 'conversation-closed' }
  | { readonly kind: 'rate-limited' };

type Actor = {
  readonly notice: CaptureNoticeActor;
  readonly reader: HistoryReader;
};

const CAPTURED_MESSAGE_SELECT = {
  id: true,
  conversationId: true,
  createdAt: true,
  deletedAt: true,
  senderId: true,
  messageType: true,
  isViewOnce: true,
  isBlurred: true,
  effectFlags: true,
  ephemeralDuration: true,
  expiresAt: true,
  attachments: { select: { isViewOnce: true, isBlurred: true, effectFlags: true } },
} as const;

type CapturedMessage = ReadableMessageRow & ContentExitProjection & { readonly senderId: string; readonly messageType?: string | null };

export type ScreenEntry = {
  readonly readAt: Date | null;
  readonly viewedOnceAt: Date | null;
  readonly ephemeralExpiresAt: Date | null;
};

const SCREEN_ENTRY_SELECT = {
  readAt: true,
  viewedOnceAt: true,
  ephemeralExpiresAt: true,
} as const;

export function captureOnceKey(params: {
  readonly actorParticipantId: string;
  readonly messageId: string;
  readonly kind: ContentCaptureKind;
}): string {
  return `capture-notice:${params.actorParticipantId}:${params.messageId}:${params.kind}`;
}

/** #18830 — où l'avis écrit pour (acteur, message, sorte) se retrouve. */
const noticeIdKey = (onceKey: string): string => `${onceKey}:notice`;

/** #18830 — au-delà, l'avis dit « 99 captures » : un client ne gonfle pas le compte sans borne (audit, 3). */
export const MAX_CAPTURE_COUNT = 99;

/** #18830 — une capture (son `captureId`) ne se compte qu'une fois ; sa durée ne s'additionne qu'une fois. */
const captureSeenKey = (onceKey: string, captureId: string, part: 'count' | 'seconds'): string =>
  `${onceKey}:${part}:${captureId}`;

export function captureRateLimitKey(params: { readonly actorParticipantId: string; readonly conversationId: string }): string {
  return `${params.actorParticipantId}:${params.conversationId}`;
}

const within = (from: Date, now: Date, maxMs: number): boolean => {
  const elapsed = now.getTime() - from.getTime();
  return elapsed >= 0 && elapsed <= maxMs;
};

/**
 * L'acteur a-t-il VU ce contenu, assez récemment pour que l'annonce soit
 * crédible ? Pur : les heures viennent de SA ligne d'accusés.
 */
export function wasOnActorScreen(params: {
  readonly nature: CapturedNature;
  readonly entry: ScreenEntry | null;
  readonly messageExpiresAt: Date | null;
  readonly now: Date;
}): boolean {
  const { nature, entry, messageExpiresAt, now } = params;
  if (!entry) return false;

  if (nature === 'view-once') {
    return entry.viewedOnceAt !== null && within(entry.viewedOnceAt, now, VIEW_ONCE_CAPTURE_WINDOW_MS);
  }

  if (entry.readAt === null || !within(entry.readAt, now, CAPTURE_AFTER_DISPLAY_MAX_MS)) return false;
  const displayEnd = entry.ephemeralExpiresAt ?? messageExpiresAt;
  return displayEnd === null || now.getTime() - displayEnd.getTime() <= CAPTURE_REPORT_GRACE_MS;
}

async function loadActor(prisma: PrismaClient, input: ContentCaptureInput): Promise<Actor | null> {
  const row = await prisma.participant.findFirst({
    where: { id: input.actorParticipantId, conversationId: input.conversationId, isActive: true, ...unsetOrNull('bannedAt') },
    select: { id: true, userId: true, displayName: true, nickname: true, user: { select: { username: true } } },
  });
  if (!row) return null;
  const isAnonymous = !row.userId;
  return {
    notice: {
      participantId: row.id,
      displayName: row.nickname || row.displayName,
      isAnonymous,
      ...(!isAnonymous && row.user?.username ? { username: row.user.username } : {}),
    },
    reader: row.userId ? { kind: 'user', userId: row.userId } : { kind: 'anonymous', participantId: row.id },
  };
}

/**
 * Close OU introuvable : `isConversationClosed(null)` vaut `false` pour ses
 * autres appelants ; ici une conversation absente (participant orphelin après
 * un nettoyage) ne reçoit pas d'avis.
 */
async function conversationIsClosed(prisma: PrismaClient, conversationId: string): Promise<boolean> {
  const conversation = await prisma.conversation.findUnique({
    where: { id: conversationId },
    select: { isActive: true, closedAt: true },
  });
  return conversation == null || isConversationClosed(conversation);
}

/** Ce qu'une nature prouvée permet d'annoncer — `null` pour l'ordinaire et la source non prouvée. */
function announceableNature(message: CapturedMessage): CapturedNature | null {
  const law = contentExitLawOfSource(message);
  if (law.nature === 'ordinary') return null;
  return law.capture === captureNoticeOutcomeOf(law.nature) ? law.nature : null;
}

/**
 * LES DEUX LECTURES DU JUGEMENT, PRISES UNE FOIS POUR LA DÉCLARATION (#23409).
 *
 * Elles étaient par MESSAGE : `readerMayReadMessage` (la participation, le
 * lien, le plancher, le masquage — trois à quatre lectures) puis un `findFirst`
 * sur l'entrée d'écran. Une déclaration de cinquante messages
 * (`CONTENT_CAPTURE_MAX_MESSAGES`) en faisait donc ~250, et c'est ce coût
 * qui rendait ce chemin le plus cher de la famille des budgets — d'où toute
 * l'arithmétique de rendu construite autour.
 *
 * `readerMayReadMessages` existe pour ça, et son doc-comment le dit : « Cent
 * messages coûtent les mêmes lectures qu'un seul, au lieu de trois cents ».
 * C'est la MÊME loi, et un témoin confronte les deux formes ligne à ligne. Avec
 * l'entrée d'écran groupée en un `findMany`, une déclaration coûte DEUX
 * interrogations — une de la loi, une de l'entrée d'écran — quel qu'en soit le
 * nombre de messages. En lectures de BASE cela vaut ~5 : la loi en fait 4 pour
 * un inscrit sans lien, 5 derrière un lien de partage et 2 à 3 pour un invité
 * anonyme (figées par `messageReadAccess.batch.test.ts`). « Deux » ou « trois »
 * lectures seraient faux — c'est le nombre d'INTERROGATIONS qui vaut deux.
 *
 * **L'ÉCHEC EST FAIL-CLOSED, ET SA PORTÉE S'ÉLARGIT — il faut le dire.** Une
 * lecture qui échoue n'autorise rien : elle est journalisée et TOUS les
 * candidats sont refusés, là où la forme unitaire n'en perdait qu'un.
 *
 * L'ESPÉRANCE est INCHANGÉE, et le premier jet de ce lot l'a écrite fausse
 * (« ~150p contre ~200p ») en comptant trois lectures d'un côté et quatre de
 * l'autre. Le compte juste est le MÊME des deux côtés — c'est la même loi et la
 * même entrée d'écran, soit `L+E` ≈ 5 (4 de loi, mesurées par
 * `messageReadAccess.batch.test.ts`, plus l'entrée ; 5 derrière un lien de
 * partage, 2 à 3 pour un invité anonyme). Donc, avec `q = (L+E)·p` :
 *
 *  - forme unitaire : chaque message tombe indépendamment, espérance **50·q** ;
 *  - forme groupée : les cinquante tombent ensemble, espérance **50·q**.
 *
 * Égal par construction. Ce qui change est la VARIANCE — et **les DEUX clients
 * la rattrapent, par conception, pour ce cas précis.**
 *
 * Il a fallu deux passages d'audit pour l'établir, et les deux premiers verdicts
 * étaient faux parce qu'ils s'arrêtaient à la couche d'ENVOI. Il est vrai
 * qu'iOS ne se replie sur REST que dans son `catch` et Android seulement sur un
 * échec. Mais `sendContentCapture` n'a qu'UN appelant de production
 * (`OutboxDispatcher+Conversation.swift`), et c'est une FILE dont la règle de
 * répartition — `ContentCaptureDispatchOutcome.of`, miroir exact entre
 * `ContentCapture.swift` et `ContentCaptureDispatchOutcome.kt` — rejoue un
 * SUCCÈS dont la liste est incomplète :
 *
 *     case .success(let noticed):
 *       let missing = Set(declared).subtracting(noticed)
 *       return missing.isEmpty || attempts >= unnoticedRetries ? .done : .retry
 *
 * `unnoticedRetries` vaut 2, et son doc-comment nomme littéralement le cas : « un
 * message JUGÉ mais non annoncé ». Un ack de succès à liste vide est donc rejoué
 * deux fois, hors requête, avec recul exponentiel, et la ligne survit au
 * relancement de l'application.
 *
 * **C'est pourquoi il n'y a PAS de réessai côté serveur.** Un premier jet en
 * avait ajouté un, justifié par « rien ne rattrape » — faux — et chiffré à
 * `50·q²`, ce qui suppose l'INDÉPENDANCE des deux tentatives. Or il était
 * immédiat, sans recul : pour les pannes qui comptent (bascule de primaire,
 * épuisement du pool, requête déterministe), `P(2ᵉ échoue | 1ᵉʳ a échoué) ≈ 1`,
 * donc l'espérance restait ≈ `50·q` — il rééchantillonnait le même instant de la
 * même panne. Il coûtait en revanche le doublement des lectures sur le chemin
 * d'échec, et, cumulé à la file cliente, jusqu'à six relevés et trois jetons de
 * déclaration sur six par minute pour un seul geste.
 *
 * La file cliente fait la même chose en mieux : hors requête, avec recul, et
 * persistante. **Un mécanisme redondant avec un mécanisme meilleur se retire.**
 *
 * **Une erreur de PROGRAMMATION remonte, et c'est désormais vrai.** Le premier
 * jet l'écrivait en laissant le `catch` tout avaler, `TypeError` compris —
 * mesuré : deux doubles de test restés au contrat unitaire rendaient
 * `readable.has is not a function`, donc une preuve vide, donc un ack VERT à
 * zéro avis sur les DEUX transports. Un défaut de cette famille perdait tous
 * les avis en silence. Les défauts du langage relèvent donc, et seules les
 * pannes de lecture sont absorbées.
 */
type CaptureEvidence = {
  readonly readable: ReadonlySet<string>;
  readonly entries: ReadonlyMap<string, ScreenEntry>;
};

/**
 * Un état de module rendu sur une porte de sécurité, donc gelé — mais **le gel
 * d'un `Set` ou d'une `Map` est COSMÉTIQUE** : `Object.freeze` scelle les
 * propriétés, pas les emplacements internes, et `Object.freeze(new Set()).add(1)`
 * réussit (mesuré). Ce qui garde vraiment, ici, c'est le type
 * `ReadonlySet`/`ReadonlyMap` ; le `freeze` ne rend immuable que l'ENVELOPPE —
 * on ne peut plus réassigner `.readable` ni `.entries`.
 */
const NO_EVIDENCE: CaptureEvidence = Object.freeze({
  readable: Object.freeze(new Set<string>()) as ReadonlySet<string>,
  entries: Object.freeze(new Map<string, ScreenEntry>()) as ReadonlyMap<string, ScreenEntry>,
});

/**
 * Un défaut du CODE n'est pas une panne de lecture : il remonte.
 *
 * **DEUX classes, et le choix des deux autres est délibéré** (second audit) :
 *
 *  - `SyntaxError` est, en Node, canoniquement levé par `JSON.parse` — donc par
 *    la DONNÉE, pas par le code. Le nommer INVERSERAIT l'intention.
 *  - `RangeError` est la classe du débordement de pile. Aucune récursion
 *    n'existe sous ce chemin aujourd'hui, et le nommer couplerait un refus
 *    fail-closed à toute récursion accidentelle future dans les cinq modules de
 *    la loi de lecture.
 *
 * **Ce que cette liste SUPPOSE, mesuré :** aucune erreur Prisma n'est un
 * `TypeError`. Les cinq classes du runtime étendent `Error`
 * (`PrismaClientInitializationError`, `…KnownRequestError`, `…RustPanicError`,
 * `…UnknownRequestError`, `…ValidationError`), la source est `provider =
 * "mongodb"` sur un `DATABASE_URL` direct — donc moteur Rust, pas de `fetch`,
 * pas de `TypeError: fetch failed` d'undici. Une réponse malformée du moteur
 * devient `…UnknownRequestError`, donc reste ABSORBÉE.
 *
 * **La réserve, écrite parce qu'elle se découvrirait autrement :** le seul
 * `TypeError` de forme DONNÉE sur ce chemin serait
 * `message.createdAt.getTime()` si `createdAt` arrivait en chaîne — ce que
 * Prisma ne fait pas, mais que ce fichier atteint par un `as unknown as
 * CapturedMessage`, soit une affirmation et non une vérification. Il
 * deviendrait un 500 là où le dépôt refusait en silence.
 *
 * **Et le coût de faire du bruit**, qu'il faut assumer : un défaut DÉTERMINISTE
 * devient une boucle de la file cliente, et elle vide le seau PLUS VITE qu'il
 * n'y paraît. `INTERNAL_ERROR` n'est pas dans la liste `isFinal` d'iOS
 * (`["UNAUTHENTICATED","VALIDATION_ERROR","NOT_A_PARTICIPANT","RATE_LIMITED","CONVERSATION_CLOSED"]`
 * plus `HTTP_4*`), donc le refus socket traverse le `catch` de
 * `sendContentCapture` et **appelle le jumeau REST** : chaque essai de file
 * dépense DEUX jetons `MESSAGE_CAPTURE`, aucun rendu (la levée précède
 * `budget.rendre`). Le seau de six est donc vidé **dès le deuxième essai**, et
 * non après le cinquième ; au-delà les appels sont refusés à la garde de budget
 * — bon marché (deux lectures) mais rejoués, `RATE_LIMITED` étant testé AVANT
 * `isFinal` sur les deux clients. **Toute capture légitime de cette fenêtre est
 * refusée.**
 *
 * « De cette FENÊTRE », pas « de cette minute » : la fenêtre de
 * `MESSAGE_CAPTURE` est alignée sur l'ÉPOQUE (#21946) alors que le recul de
 * `RetryPolicy.messageOutbox` étale la séquence sur ~30 s, donc elle peut
 * chevaucher deux fenêtres.
 *
 * Faire du bruit reste le bon choix — un défaut déguisé en « rien à annoncer »
 * perd TOUS les avis en silence — mais il coûte l'avis d'une capture sans
 * rapport, et c'est écrit ici pour que le prochain lot le sache.
 */
const isProgrammingError = (error: unknown): boolean =>
  error instanceof TypeError || error instanceof ReferenceError;

async function readEvidence(
  deps: ContentCaptureDeps,
  params: {
    readonly actor: Actor;
    readonly conversationId: string;
    readonly candidates: readonly CapturedMessage[];
    readonly now: Date;
  },
): Promise<CaptureEvidence> {
  const { candidates } = params;
  if (candidates.length === 0) return NO_EVIDENCE;
  try {
    return await readEvidenceOnce(deps, params);
  } catch (error) {
    if (isProgrammingError(error)) throw error;
    logger.warn('capture evidence unreadable — messages refused', {
      conversationId: params.conversationId,
      candidates: candidates.length,
      error: error instanceof Error ? error.message : String(error),
    });
    return NO_EVIDENCE;
  }
}

async function readEvidenceOnce(
  deps: ContentCaptureDeps,
  params: {
    readonly actor: Actor;
    readonly conversationId: string;
    readonly candidates: readonly CapturedMessage[];
    readonly now: Date;
  },
): Promise<CaptureEvidence> {
  const { actor, conversationId, candidates, now } = params;
  const mayRead = deps.mayRead ?? readerMayReadMessages;
  const readable = await mayRead(deps.prisma, {
    reader: actor.reader,
    conversationId,
    messages: candidates,
    now,
    whenHidingUnreadable: 'refuse',
  });
  const ids = candidates.filter((message) => readable.has(message.id)).map((message) => message.id);
  if (ids.length === 0) return { readable, entries: new Map() };
  const rows = (await deps.prisma.messageStatusEntry.findMany({
    where: { messageId: { in: ids }, participantId: actor.notice.participantId },
    select: { messageId: true, ...SCREEN_ENTRY_SELECT },
  })) as readonly (ScreenEntry & { readonly messageId: string })[];
  return { readable, entries: new Map(rows.map((row) => [row.messageId, row])) };
}

/** Ce qu'un message peut être annoncé SANS rien lire — le filtre d'avant la preuve. */
function announceableWithoutReading(
  params: { readonly actor: Actor; readonly message: CapturedMessage },
): CapturedNature | null {
  const { actor, message } = params;
  if (message.senderId === actor.notice.participantId) return null;
  // Un message système n'est pas un contenu : un avis de capture, qui porte une
  // échéance, se lirait sinon comme une flamme — et s'annoncerait capturé.
  if (message.messageType === 'system') return null;
  return announceableNature(message);
}

/** Le jugement, désormais PUR : toute sa preuve a été relevée pour la déclaration. */
function judge(
  params: {
    readonly actor: Actor;
    readonly message: CapturedMessage;
    readonly nature: CapturedNature;
    readonly evidence: CaptureEvidence;
    readonly now: Date;
  },
): CapturedNature | null {
  const { message, nature, evidence, now } = params;
  if (!evidence.readable.has(message.id)) return null;
  const seen = wasOnActorScreen({
    nature,
    entry: evidence.entries.get(message.id) ?? null,
    messageExpiresAt: message.expiresAt ? new Date(message.expiresAt) : null,
    now,
  });
  return seen ? nature : null;
}

type NoticeAttempt = 'written' | 'tallied' | 'already-noticed' | 'budget-spent' | 'not-written';

/**
 * Porte l'avis à son audience. Ne rejette jamais : l'avis est écrit, et une
 * remise manquée se rattrape par la page et `/sync`, filtrées pareil.
 */
async function deliverNotice(
  deps: ContentCaptureDeps,
  params: { readonly written: unknown; readonly actor: Actor; readonly message: CapturedMessage; readonly now: Date },
): Promise<void> {
  const { written, actor, message, now } = params;
  if (!deps.deliver) return;
  try {
    const recipients = await captureNoticeAudience(deps.prisma, {
      conversationId: message.conversationId,
      noticeSenderId: actor.notice.participantId,
      captured: { id: message.id, createdAt: new Date(message.createdAt), deletedAt: message.deletedAt, senderId: message.senderId },
      now,
    });
    await deps.deliver({
      message: written,
      conversationId: message.conversationId,
      recipients,
      unreadRecipients: recipients.filter((r) => r.id === message.senderId && r.id !== actor.notice.participantId),
    });
  } catch (error) {
    logger.warn('capture notice written but not delivered', {
      messageId: message.id,
      error: error instanceof Error ? error.message : String(error),
    });
  }
}

/**
 * #18830 — la durée d'un enregistrement s'additionne UNE fois par `captureId` :
 * la fin d'un enregistrement se déclare avec l'identifiant de son début, et un
 * réessai ne double rien. Sans identifiant, aucune durée n'est comptée.
 */
async function claimedSeconds(
  deps: ContentCaptureDeps,
  params: { readonly onceKey: string; readonly report: ContentCaptureBody },
): Promise<number> {
  const { report, onceKey } = params;
  if (report.kind !== 'recording' || !report.captureId || !report.recordingSeconds) return 0;
  const first = await deps.dedup.setnx(captureSeenKey(onceKey, report.captureId, 'seconds'), '1', CAPTURE_ONCE_TTL_SECONDS);
  return first ? report.recordingSeconds : 0;
}

async function rememberNoticeId(deps: ContentCaptureDeps, params: { readonly onceKey: string; readonly written: unknown }): Promise<void> {
  const id = (params.written as { id?: unknown }).id;
  if (typeof id !== 'string') return;
  try {
    await deps.dedup.set(noticeIdKey(params.onceKey), id, CAPTURE_ONCE_TTL_SECONDS);
  } catch (error) {
    logger.warn('capture notice id not remembered', { error: error instanceof Error ? error.message : String(error) });
  }
}

/**
 * #18830 — une capture SUIVANTE de la même sorte ne crée pas d'avis : elle se
 * compte sur celui qui existe (nombre de captures distinctes, durée cumulée
 * des enregistrements), qui est réécrit puis remis de nouveau à son audience
 * sous le MÊME identifiant. Un avis introuvable, supprimé ou qui ne nomme pas
 * ce message n'est pas touché — rien n'est recréé. Ne rejette jamais.
 */
async function tallyOnExistingNotice(
  deps: ContentCaptureDeps,
  params: {
    readonly onceKey: string;
    readonly actor: Actor;
    readonly message: CapturedMessage;
    readonly input: ContentCaptureInput;
    readonly now: Date;
  },
): Promise<'tallied' | 'already-noticed' | 'budget-spent'> {
  const { onceKey, actor, message, input, now } = params;
  const hourlyKey = captureRateLimitKey({ actorParticipantId: actor.notice.participantId, conversationId: input.conversationId });
  // Déclaré HORS du `try` : le `catch` qui suit rend `already-noticed`, et un
  // jeton pris avant la levée doit pouvoir être rendu comme les autres.
  let hourly: RateLimitSpend | null = null;
  /**
   * **LE JETON HORAIRE SE REND ICI, PAS À LA DÉCLARATION** (#23409).
   *
   * #23402 le faisait voyager jusqu'au rendu de la déclaration, pour qu'UNE
   * question — « ce rejeu a-t-il droit d'être gratuit ? » — décide de tout ce
   * que la déclaration avait dépensé sans écrire. Deux symptômes mesurés, et le
   * second perd un avis :
   *
   *  - en déclaration MIXTE, le jeton collecté était JETÉ parce qu'un VOISIN
   *    avait écrit ;
   *  - à seau horaire presque plein, un seul rejeu ÉPINGLAIT le plafond — le
   *    premier no-op prenait l'avant-dernier jeton, le second était refusé, la
   *    boucle `break`, rien n'était rendu, et **la capture suivante, neuve et
   *    légitime, n'écrivait plus aucun avis**.
   *
   * Le rendu sur place n'a besoin d'AUCUNE allocation, et c'est ce qui dissout
   * l'objection de #23402 (« deux allocations laisseraient l'une ouverte quand
   * l'autre est fermée ») : il n'y en a toujours qu'une, celle de la
   * déclaration.
   *
   * **Mais pas pour la raison que le premier jet donnait.** Il écrivait « le
   * seau horaire borne les ÉCRITURES, donc son rendu n'ouvre aucune LECTURE » —
   * et l'audit adversarial l'a mesuré faux : le seau horaire était aussi, de
   * fait, ce qui ARRÊTAIT cette boucle, et chaque no-op y coûte une lecture
   * (`dedup.get` + `message.findUnique`). Rendre le jeton est précisément ce qui
   * laisse la boucle avancer. Le rendu OUVRE donc des lectures.
   *
   * Ce qui tient, et qui est vérifiable : **elles sont BORNÉES, et le plafond ne
   * bouge pas.** Un rendu ouvre au plus `CONTENT_CAPTURE_MAX_MESSAGES` (50)
   * lectures par déclaration, et les déclarations sont bornées par
   * `MESSAGE_CAPTURE` (6/min) plus son allocation `MESSAGE_CAPTURE_REPLAY`
   * (6/min) — soit **600 `message.findUnique` par minute et par (acteur,
   * conversation)**. Et c'est le chiffre d'AVANT le lot : sur le chemin dominant
   * (le rejeu pur), l'ancien canal `extras` rendait déjà tous ces jetons en un
   * seul `rendre()`, donc le seau n'épinglait pas davantage.
   *
   * Ce que le seau horaire borne vraiment, lui, ce sont les ÉCRITURES : un avis
   * écrit, ou un compte réécrit, GARDE son jeton, donc le plafond de trente
   * avis par heure tient quoi qu'on rende — et c'est cela qui rend le rendu
   * sûr, pas l'absence de lectures.
   */
  let reclaimed = false;
  const reclaimHourly = async (): Promise<void> => {
    // VERROUILLÉ, et il faut dire pourquoi : ce rendu est appelé depuis le `try`
    // (branche no-op) ET depuis le `catch`. Sans verrou, un `giveBack` qui
    // rejette dans le `try` ferait rendre une SECONDE fois depuis le `catch` —
    // un jeton horaire gratuit — et le rejet du second, situé DANS le `catch`,
    // s'échapperait de cette fonction, dont le contrat dit « ne rejette
    // jamais » : l'ack deviendrait `INTERNAL_ERROR`. Avec le limiteur de
    // production c'est inatteignable (`releaseClusterWindow` avale tout), mais
    // le port est STRUCTUREL, donc un double est libre de rejeter : piège armé,
    // et `capture-budget.ts` garde exactement ce risque par son `once()`.
    if (reclaimed || !hourly) return;
    reclaimed = true;
    try {
      await deps.limiter.giveBack(hourlyKey, SOCKET_RATE_LIMITS.MESSAGE_CAPTURE_NOTICES_HOURLY, hourly);
    } catch (error) {
      logger.warn('hourly capture-notice token not given back', {
        messageId: message.id,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  };
  try {
    const noticeId = await deps.dedup.get(noticeIdKey(onceKey));
    if (!noticeId || !input.report.captureId) return 'already-noticed';
    const row = (await deps.prisma.message.findUnique({
      where: { id: noticeId },
      select: { id: true, conversationId: true, deletedAt: true, metadata: true },
    })) as { id: string; conversationId: string; deletedAt: Date | null; metadata: unknown } | null;
    const current = row && !row.deletedAt && row.conversationId === input.conversationId ? parseCaptureNotice(row.metadata) : null;
    if (!current || current.capturedMessageId !== message.id || current.actor.participantId !== actor.notice.participantId) return 'already-noticed';

    // La réécriture compte dans le budget horaire des avis, AVANT de consommer
    // les clés « déjà vu » : un refus ne perd ni la capture ni sa durée, et
    // arrête la déclaration comme à la création (audit #18830, 2 et a/c).
    //
    // #23402 — cet ordre est la RAISON pour laquelle ce jeton se rend au lieu de
    // se déplacer : le descendre sous la garde du no-op consommerait les clés
    // « déjà vu » avant de savoir si le budget passe, et un refus perdrait la
    // capture — exactement ce que #18830 a écrit cet ordre pour éviter. On garde
    // donc l'ordre, et on RÉPARE le jeton (`spend`, pas `checkLimit` : un rendu
    // prend le DÉBIT, jamais sa seule fenêtre — #21946).
    hourly = await deps.limiter.spend(hourlyKey, SOCKET_RATE_LIMITS.MESSAGE_CAPTURE_NOTICES_HOURLY);
    if (!hourly.allowed) return 'budget-spent';
    const isNewCapture = (current.count ?? 1) < MAX_CAPTURE_COUNT && await deps.dedup.setnx(
      captureSeenKey(onceKey, input.report.captureId, 'count'), '1', CAPTURE_ONCE_TTL_SECONDS,
    );
    const seconds = await claimedSeconds(deps, { onceKey, report: input.report });
    if (!isNewCapture && seconds === 0) {
      await reclaimHourly();
      return 'already-noticed';
    }

    const next = captureNoticeMetadata({
      actor: current.actor,
      capturedMessageId: current.capturedMessageId,
      nature: current.nature,
      captureKind: current.captureKind,
      sentAt: new Date(current.sentAt),
      count: (current.count ?? 1) + (isNewCapture ? 1 : 0),
      recordedSeconds: boundedSeconds((current.recordedSeconds ?? 0) + seconds, message, now),
    });
    const written = await deps.prisma.message.update({
      where: { id: noticeId },
      data: { content: captureNoticeFallbackText(next), metadata: next },
    } as never);
    await deliverNotice(deps, { written, actor, message, now });
    return 'tallied';
  } catch (error) {
    logger.warn('capture notice not tallied', {
      messageId: message.id,
      error: error instanceof Error ? error.message : String(error),
    });
    // La réécriture a levé : le jeton est un débit dont l'écriture n'a pas eu
    // lieu, et la doctrine du dépôt le rend (#20795).
    await reclaimHourly();
    return 'already-noticed';
  }
}

/** #18830 — un enregistrement ne dure pas plus longtemps que le message n'existe (audit, 3). */
function boundedSeconds(seconds: number, message: CapturedMessage, now: Date): number {
  const alive = Math.max(0, Math.floor((now.getTime() - new Date(message.createdAt).getTime()) / 1000));
  return Math.min(seconds, alive);
}

async function noticeOne(
  deps: ContentCaptureDeps,
  params: {
    readonly actor: Actor;
    readonly message: CapturedMessage;
    readonly nature: CapturedNature;
    readonly input: ContentCaptureInput;
    readonly now: Date;
  },
): Promise<NoticeAttempt> {
  const { actor, message, nature, input, now } = params;
  const onceKey = captureOnceKey({ actorParticipantId: actor.notice.participantId, messageId: message.id, kind: input.report.kind });
  if (!(await deps.dedup.setnx(onceKey, '1', CAPTURE_ONCE_TTL_SECONDS))) {
    return tallyOnExistingNotice(deps, { onceKey, actor, message, input, now });
  }

  /* `spend` plutôt que `checkLimit` : le jeton horaire se REND quand la base
     refuse d'écrire l'avis (#23406), et un `checkLimit` ne rend pas de débit à
     créditer. La lecture consomme dans les deux cas — ce n'est pas une sonde. */
  const hourlyKey = captureRateLimitKey({ actorParticipantId: actor.notice.participantId, conversationId: input.conversationId });
  const hourly = await deps.limiter.spend(hourlyKey, SOCKET_RATE_LIMITS.MESSAGE_CAPTURE_NOTICES_HOURLY);
  if (!hourly.allowed) {
    await deps.dedup.del(onceKey);
    return 'budget-spent';
  }

  const seconds = await claimedSeconds(deps, { onceKey, report: input.report });
  if (input.report.captureId) {
    await deps.dedup.setnx(captureSeenKey(onceKey, input.report.captureId, 'count'), '1', CAPTURE_ONCE_TTL_SECONDS);
  }
  const metadata = captureNoticeMetadata({
    actor: actor.notice,
    capturedMessageId: message.id,
    nature,
    captureKind: input.report.kind,
    sentAt: new Date(message.createdAt),
    recordedSeconds: boundedSeconds(seconds, message, now),
  });
  const outcome = await postSystemNoticeWithOutcome(
    { prisma: deps.prisma },
    {
      conversationId: input.conversationId,
      senderParticipantId: actor.notice.participantId,
      content: captureNoticeFallbackText(metadata),
      metadata,
      expiresAt: captureNoticeExpiresAt({
        capturedExpiresAt: message.expiresAt ? new Date(message.expiresAt) : null,
        noticeAt: now,
      }),
      advanceConversationClock: false,
    },
  );
  if (outcome.kind === 'written') {
    const written = outcome.message;
    await rememberNoticeId(deps, { onceKey, written });
    await deliverNotice(deps, { written, actor, message, now });
    return 'written';
  }
  await deps.dedup.del(onceKey);
  /**
   * **LE JETON HORAIRE SE REND SI, ET SEULEMENT SI, RIEN N'A ÉTÉ ÉCRIT**
   * (#23406). `postSystemNoticeWithOutcome` distingue les deux façons de ne
   * rien servir, et elles s'arbitrent à l'opposé :
   *
   * - `not-persisted` — `message.create` a LEVÉ. Famille `givenBackOnFailure`
   *   (#20795) : un débit accepté dont l'écriture n'a pas eu lieu se rend. Le
   *   rendu est DIRECT, pas par `budget.rendre` : celui-là est borné par
   *   l'allocation de REJEU, et un échec de base n'est pas un rejeu — mêler
   *   les deux sémantiques laisserait des rejeux épuiser le rendu des échecs.
   *   Il n'est borné par RIEN d'autre, et c'est instruit : provoquer ce chemin
   *   exige que la base refuse d'écrire, ce qu'un client ne décide pas — et si
   *   elle refuse, les lectures que le rendu dispense portent sur une base
   *   indisponible, donc il n'y a aucune amplification à y gagner.
   * - `sealed` — la ligne A ÉTÉ écrite, puis scellée parce que la conversation
   *   est obsolète (#14643). **Le jeton reste payé parce que l'écriture A EU
   *   LIEU** : `givenBackOnFailure` rend un débit dont l'écriture n'a PAS eu
   *   lieu, et c'est le seul discriminant de la doctrine. La ressource a été
   *   consommée ; la rendre invisible ne la rend pas gratuite.
   *
   *   Et il n'y a **aucune surface d'abus à arbitrer**, dans un sens ni dans
   *   l'autre : cet état n'est atteignable que par la COURSE de #14643 — la
   *   déclaration admise sur une conversation vivante, obsolétée pendant la
   *   composition de l'avis. `Conversation.deletedAt` a UN seul écrivain
   *   (`obsoleteConversation.ts`), qui le pose dans le MÊME `data` que
   *   `isActive: false` et `closedAt`, si bien que la garde d'entrée
   *   (`isConversationClosed`) refuse toute déclaration SUIVANTE. Un acteur ne
   *   peut donc pas boucler : chaque passage lui coûte la destruction
   *   irréversible d'une conversation, et la suivante est refusée à l'entrée.
   */
  if (outcome.kind === 'not-persisted') {
    await deps.limiter.giveBack(hourlyKey, SOCKET_RATE_LIMITS.MESSAGE_CAPTURE_NOTICES_HOURLY, hourly);
  }
  return 'not-written';
}

export async function recordContentCapture(
  deps: ContentCaptureDeps,
  input: ContentCaptureInput,
): Promise<ContentCaptureOutcome> {
  const now = (deps.now ?? (() => new Date()))();

  const actor = await loadActor(deps.prisma, input);
  if (!actor) return { kind: 'not-a-participant' };
  if (await conversationIsClosed(deps.prisma, input.conversationId)) return { kind: 'conversation-closed' };

  // #23402 — le jeton de la déclaration se REND quand l'avis était déjà écrit :
  // le contrat client prescrit le rejeu (socket puis repli REST au même
  // `captureId`), et ce seau est le plus serré de la famille. Un budget épuisé
  // ne coûte pas une imprécision, il perd l'avis — la seule chose qui apprend à
  // la victime que son contenu éphémère a été capturé. Détail et bornes :
  // `socketio/utils/capture-budget.ts`.
  const budget = await spendCaptureDeclarationBudget({
    limiter: deps.limiter,
    actorKey: captureRateLimitKey({ actorParticipantId: actor.notice.participantId, conversationId: input.conversationId }),
    budget: SOCKET_RATE_LIMITS.MESSAGE_CAPTURE,
    replayAllowance: SOCKET_RATE_LIMITS.MESSAGE_CAPTURE_REPLAY,
  });
  if (!budget.allowed) return { kind: 'rate-limited' };

  const rows = (await deps.prisma.message.findMany({
    where: { id: { in: [...input.report.messageIds] }, conversationId: input.conversationId },
    select: CAPTURED_MESSAGE_SELECT,
  })) as unknown as CapturedMessage[];
  const byId = new Map(rows.map((row) => [row.id, row]));
  const declared = input.report.messageIds
    .map((id) => byId.get(id))
    .filter((row): row is CapturedMessage => row !== undefined);

  // #23409 — LA PREUVE EST RELEVÉE UNE FOIS, pas par message. Les candidats
  // sont ceux que le filtre SANS LECTURE n'a pas déjà écartés : un message de
  // l'acteur, un message de service ou un contenu ordinaire ne coûte aucune
  // lecture, et n'a pas à entrer dans la borne du `in`.
  const candidates = declared.flatMap((message) => {
    const nature = announceableWithoutReading({ actor, message });
    return nature === null ? [] : [{ message, nature }];
  });
  const evidence = await readEvidence(deps, {
    actor,
    conversationId: input.conversationId,
    candidates: candidates.map((candidate) => candidate.message),
    now,
  });

  const noticed: string[] = [];
  const attempts: NoticeAttempt[] = [];
  let written = 0;
  // #23402 (audit adversarial) — un message JUGÉ puis ÉCARTÉ est du travail
  // fait, et il ne pousse aucun `attempt` : le discriminant d'en bas ne pouvait
  // pas le voir. Depuis #23409 ce travail ne croît PLUS avec le nombre de
  // sondes — la preuve coûte deux interrogations pour la déclaration entière — mais
  // le discriminant reste conservateur : rendre un SONDAGE ferait du juge une
  // lecture gratuite, et c'est une surface d'énumération, pas une question de
  // coût.
  //
  // Et `probed` est posé AVANT la boucle pour ce que le filtre sans lecture a
  // écarté : un message de l'acteur, de service, ou ordinaire. Le bord que le
  // premier jet décrivait ici — un tel message placé APRÈS la borne de
  // `MAX_NOTICES_PER_REPORT`, jamais jugé donc ne posant pas `probed` — est
  // INERTE, et l'audit l'a montré : `written` ne monte que sur
  // `'written' | 'tallied'`, donc des rejeux purs le laissent à zéro et la borne
  // ne se déclenche jamais ; et si elle se déclenche, c'est qu'au moins dix
  // `attempts` ont écrit, donc `every(=== 'already-noticed')` est faux et aucun
  // rendu n'a lieu de toute façon. La borne et le rendu sont mutuellement
  // exclusifs, et `probed` n'alimente rien d'autre que le rendu.
  let probed = declared.length !== candidates.length;
  for (const { message, nature: announceable } of candidates) {
    if (written >= MAX_NOTICES_PER_REPORT) break;
    const nature = judge({ actor, message, nature: announceable, evidence, now });
    if (!nature) {
      probed = true;
      continue;
    }
    const attempt = await noticeOne(deps, { actor, message, nature, input, now });
    attempts.push(attempt);
    if (attempt === 'budget-spent') break;
    if (attempt === 'written' || attempt === 'tallied') written += 1;
    if (attempt !== 'not-written') noticed.push(message.id);
  }

  // LE DISCRIMINANT DU RENDU, et il a DEUX moitiés (#23402).
  //
  // 1. la déclaration n'a produit QUE des `already-noticed`, et au moins un ;
  // 2. **aucun message n'a été jugé puis écarté** — sans quoi une déclaration
  //    MIXTE (un message déjà annoncé, plus quarante-neuf sondes jamais lues)
  //    serait rendue, et les quarante-neuf `judge` qu'elle a payés deviendraient
  //    gratuits. `messageIds` est plafonné à cinquante
  //    (`CONTENT_CAPTURE_MAX_MESSAGES`), et `MAX_NOTICES_PER_REPORT` ne borne
  //    que les avis ÉCRITS : sur un rejeu pur, `written` reste à zéro et la
  //    boucle parcourt les cinquante.
  //
  // La première moitié seule était la rédaction d'origine, et **un audit
  // adversarial l'a cassée** : elle ferme le cas où TOUT est non annonçable
  // (aucun `attempt`, donc `length === 0`) et laisse ouverte la déclaration
  // mixte, qui est la forme utile pour un attaquant. Rendre un SONDAGE du juge
  // en ferait une lecture gratuite — une surface d'énumération de ce qui est
  // éphémère et de ce qui a été lu.
  //
  // Le prix de cette seconde moitié est assumé : un rejeu LÉGITIME dont un
  // message est sorti de sa fenêtre d'affichage entre-temps ne se rend plus. Il
  // paie, exactement comme avant ce lot — dégradation monotone.
  if (!probed && attempts.length > 0 && attempts.every((attempt) => attempt === 'already-noticed')) {
    await budget.rendre();
  }

  return { kind: 'recorded', noticedMessageIds: noticed };
}
