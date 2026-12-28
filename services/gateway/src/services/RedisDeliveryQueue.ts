import type Redis from 'ioredis';
import type { CacheStore } from './CacheStore';
import type { QueuedMessagePayload } from '@meeshy/shared/types/delivery-queue';
import {
  DELIVERY_QUEUE_MAX_PER_USER,
  DELIVERY_QUEUE_PREFIX,
  DELIVERY_QUEUE_TTL_SECONDS,
} from '@meeshy/shared/types/delivery-queue';
import { carriesMessageText } from '../socketio/queuedEventContract';
import { destroyedAtBound, readBoundedPushReply } from './deliveryQueueBound';
import { markDestroyed, messageIndexKey, pushToQueue, putBackInQueue, queueKey, removeFromQueue, takeWholeQueue } from './deliveryQueueScripts';
import { byEnqueuedAt, dedupIdentity, normalizedEventType } from './deliveryQueueOrdering';
import type { ReplayHold } from './deliveryQueueHold';
import {
  countInHeap, heapSlice, putInHeap, restoreInHeap, sweepHeap, takeFromHeap,
  type BoundEviction, type HeapSlice,
} from './deliveryQueueHeapSlice';
import { enhancedLogger } from '../utils/logger-enhanced';
import type { DeliveryQueueSealer } from './deliveryQueueSealing';
import { ServerAtRestUnavailableError, ServerAtRestUnreadableError } from './messaging/serverAtRest';
import { DEFAULT_UNSEALED_BUDGET, UnsealedRetentionBudget, type UnsealedBudgetLimits } from './deliveryQueueUnsealedBudget';
import { admittedToHeap, type HeapAdmission } from './deliveryQueueHeapAdmission';
import { UNVERIFIED_SOLE_INSTANCE, type SoleInstanceWitness } from './gatewayInstanceCensus';
import { processDeliveryQueueSealMetrics, type DeliveryQueueSealMetrics } from './metrics/deliveryQueueSealMetrics';

const logger = enhancedLogger.child({ module: 'RedisDeliveryQueue' });

/**
 * Cette ligne brute est-elle une copie PORTEUSE DE TEXTE de ce message ?
 *
 * Les deux conditions sont indissociables. `messageId` seul purgerait aussi
 * l'annonce de mort qu'on vient d'enfiler pour le même message — c'est-à-dire
 * le seul événement qui dit au client de retirer la bulle, et la purge
 * laisserait alors le message affiché pour toujours chez l'absent : le défaut
 * que `carriesMessageText` existe pour empêcher du côté de la REMISE
 * (#16685), rejoué du côté du STOCKAGE.
 *
 * Une ligne ILLISIBLE rend `false`, et le sens est instruit. On ne peut pas
 * prouver qu'elle porte ce message, donc la détruire reviendrait à effacer un
 * inconnu sur une homonymie supposée. Et ce qu'on laisse n'est pas remis :
 * `parseRawEntries` jette déjà toute ligne informe au drain, et `cleanup()`
 * la retire à son échéance. La fenêtre est bornée, la destruction ne l'est pas.
 */
function isTextBearingCopyOf(raw: string, messageId: string): boolean {
  try {
    return isTextOf(JSON.parse(raw) as QueuedMessagePayload, messageId);
  } catch {
    return false;
  }
}

function isTextOf(entry: QueuedMessagePayload, messageId: string): boolean {
  return entry.messageId === messageId && carriesMessageText(entry.eventType);
}

// Parse a Redis LRANGE result into typed entries, dropping (not throwing on)
// any value that fails to decode so one corrupt entry can never poison a whole
// drain. `context` names the caller for the diagnostic log line.
//
// #16706 — `'peek'` a quitté cette union avec la méthode qui la portait. La
// garder « au cas où » aurait fait du type une documentation d'un lecteur qui
// n'existe plus, et c'est exactement ce que le retrait de `peek` corrige.
function parseRawEntries(raw: string[], userId: string, context: 'drain'): QueuedMessagePayload[] {
  return raw.flatMap(entry => {
    try {
      return [JSON.parse(entry) as QueuedMessagePayload];
    } catch {
      logger.error(`RedisDeliveryQueue: malformed entry in ${context}, dropping`, { userId, length: entry.length });
      return [];
    }
  });
}

// Dedup identity: the same key enqueue() keeps unique per slice — the entry's
// `dedupKey` if set (reactions scope it to messageId:reactor:emoji), else its
// `messageId` — paired with the normalized eventType. Mirrors ENQUEUE_DEDUP_LUA
// and the memory-path findIndex.
// Collapse duplicate (dedup identity, eventType) entries left by MERGING the
// memory-fallback and Redis slices. enqueue() enforces one-entry-per-identity
// WITHIN each slice independently (Redis via ENQUEUE_DEDUP_LUA, memory via
// findIndex), but a mid-outage interleave can leave one copy in EACH slice —
// e.g. an 'edited' for message M reached Redis, then a transient blip sent the
// next 'edited' to memory. Concatenating both replays the event twice:
// harmless-but-redundant for an idempotent edit/reaction, a DUPLICATE message
// bubble for a 'new'. Keep only the newest copy per identity — the same
// supersede rule enqueue() applies in-slice — restoring the one-entry-per-
// identity invariant the drain/peek consumers rely on. Input is assumed already
// byEnqueuedAt-sorted (ascending); walking newest→oldest keeps the newest copy
// at its own slot, so the surviving order stays byEnqueuedAt.
function collapseCrossSliceDuplicates(sorted: QueuedMessagePayload[]): QueuedMessagePayload[] {
  const seen = new Set<string>();
  const kept: QueuedMessagePayload[] = [];
  for (let i = sorted.length - 1; i >= 0; i--) {
    const identity = dedupIdentity(sorted[i]);
    if (seen.has(identity)) continue;
    seen.add(identity);
    kept.push(sorted[i]);
  }
  return kept.reverse();
}

// Les bornes du tas — ses deux usages et leurs plafonds — vivent dans
// `deliveryQueueHeapSlice.ts` (#19946).

/**
 * #12822 (M3) — une entrée scellée qui ne se rouvre pas est JETÉE seulement si
 * le chiffré ne s'authentifie pas ou si la charge est informe : rien ne la
 * rouvrira jamais. Toute autre cause (base des clés injoignable, clé maîtresse
 * absente ou erronée le temps d'un déploiement, clé de données introuvable)
 * peut passer : l'entrée est remise en file, dans sa limite de 48 h.
 */
function isPermanentlyUnreadable(error: unknown): boolean {
  if (error instanceof SyntaxError) return true;
  return error instanceof ServerAtRestUnreadableError
    && (error.reason === 'authentication-failed' || error.reason === 'malformed');
}

/**
 * #19827 — le JUMEAU d'`isPermanentlyUnreadable`, à l'ENFILAGE, et il ne rend
 * pas le même verdict sur les mêmes causes : les deux ne paient pas la même
 * chose pour garder.
 *
 * Au drain, l'entrée gardée est SCELLÉE — la garder ne retient aucun clair, donc
 * la moindre chance de rouvrir plus tard vaut d'être attendue, clé maîtresse
 * absente comprise. Ici l'entrée gardée est EN CLAIR dans le tas : on ne garde
 * que ce qu'une attente peut débloquer SANS redémarrage, puisqu'un redémarrage
 * vide le tas.
 *
 * Permanent, donc :
 * - la charge ne se sérialise pas (`TypeError` de `JSON.stringify`) — aucune
 *   clé ne changera cela ;
 * - la clé maîtresse manque, est de mauvaise longueur, ou n'ouvre pas la clé de
 *   la conversation : le remède est une variable d'environnement et un
 *   redémarrage, et le tas ne traverse pas le redémarrage.
 *
 * Transitoire, et c'est le cas qui motive #19827 : la clé de la conversation
 * n'a pas pu être CRÉÉE (base injoignable, élection de primaire, conflit
 * d'écriture — `ConversationKeyGenerationFailedError`, #19786), la base des
 * clés est injoignable (`key-unavailable`), ou la cause ne se lit pas. Une
 * cause inconnue est transitoire PAR DÉFAUT : détruire une livraison demande
 * une raison, la garder n'en demande pas.
 */
function isPermanentlyUnsealable(error: unknown): boolean {
  if (error instanceof TypeError || error instanceof SyntaxError) return true;
  return error instanceof ServerAtRestUnavailableError
    && (error.reason === 'missing' || error.reason === 'invalid-length' || error.reason === 'key-unwrap-failed');
}

/**
 * Ce qu'`enqueue` doit faire d'une entrée préparée. `keep` est la seule forme
 * qui porte une entrée NON scellée : elle ne part pas vers Redis.
 */
type SealVerdict =
  | { readonly outcome: 'seal'; readonly entry: QueuedMessagePayload }
  | { readonly outcome: 'keep'; readonly entry: QueuedMessagePayload; readonly reason: string }
  | { readonly outcome: 'drop' };

function isStillLive(entry: QueuedMessagePayload, now: number): boolean {
  const millis = new Date(entry.enqueuedAt).getTime();
  return Number.isFinite(millis) && now - millis < DELIVERY_QUEUE_TTL_SECONDS * 1000;
}

/**
 * Une entrée a-t-elle dépassé la fenêtre de rétention ? Le troisième lecteur de
 * `enqueuedAt`, et le dernier à traiter une date ILLISIBLE.
 *
 * `new Date('…').getTime()` rend `NaN` sur une date informe, et `NaN <= cutoff`
 * est FALSE : `cleanup()` jugeait donc l'entrée FRAÎCHE, et elle le restait à
 * chaque passage. Le TTL de la clé ne la sauve pas — `EXPIRE` est rejoué à
 * CHAQUE enfilage, donc la clé d'un compte actif ne vient jamais à échéance — et
 * les deux autres filets dépendent d'un événement qui peut ne jamais venir (le
 * drain exige une reconnexion ; la purge par message, un index qui expire lui
 * aussi par TTL). `cleanup()` est le seul qui tourne tout seul : le CLAIR d'un
 * message pouvait donc rester ici, et dans les sauvegardes AOF, au-delà des
 * 48 h que le doc-comment d'`isTextBearingCopyOf` revendique comme borne.
 *
 * Non finie ⇒ PÉRIMÉE, soit l'arbitrage d'`isStillLive` ci-dessus, et non
 * celui d'`enqueuedAtMillis`, qui RANGE une entrée non datée plutôt que de la
 * jeter. Les deux ne se contredisent pas, ils répondent à deux questions : le
 * tri décide d'un ORDRE dans un drain qui a lieu maintenant, celui-ci décide
 * d'une ÉCHÉANCE. Une entrée dont on ne peut pas montrer qu'elle est dans la
 * fenêtre ne peut pas servir d'appui à une affirmation de borne.
 *
 * Cohérence interne, au passage : une ligne non-JSON est DÉJÀ jetée (le `catch`
 * de `cleanup`). Garder une ligne JSON dont la date ne se lit pas traitait la
 * plus lisible des deux avec plus d'indulgence.
 */
function isPastRetention(entry: QueuedMessagePayload, cutoff: number): boolean {
  const millis = new Date(entry.enqueuedAt).getTime();
  return !Number.isFinite(millis) || millis <= cutoff;
}

/** Ce qu'un drain a retiré, et le tas d'où vient chaque entrée que Redis ne portait pas. */
type TakenEntries = {
  readonly entries: QueuedMessagePayload[];
  readonly heapOf: ReadonlyMap<QueuedMessagePayload, HeapSlice>;
};

type ReplayPlan = { readonly replay: QueuedMessagePayload[]; readonly retry: QueuedMessagePayload[] };

/** #12822 — `sealAtRest` : la charge appartient à une conversation chiffrée au repos. */
export type DeliveryQueueEnqueueOptions = { readonly sealAtRest?: boolean };

/** #19945 — la série et le budget du clair gardé ; #19947 — le témoin d'instance unique (défaut : non attestée). */
export type RedisDeliveryQueueOptions = {
  readonly metrics?: Pick<DeliveryQueueSealMetrics, 'unsealed'>;
  readonly unsealedBudget?: UnsealedBudgetLimits;
  readonly soleInstance?: SoleInstanceWitness;
};

export class RedisDeliveryQueue {
  /** Le tas, un usage par carte (#19946) : `memoryQueue` le repli de panne, `unsealedQueue` le clair gardé. */
  private memoryQueue: Map<string, QueuedMessagePayload[]> = new Map();
  private readonly unsealedQueue: Map<string, QueuedMessagePayload[]> = new Map();
  private readonly outageHeap: HeapSlice = heapSlice('outage', this.memoryQueue);
  private readonly unsealedHeap: HeapSlice = heapSlice('unsealed', this.unsealedQueue);
  private readonly heaps: readonly HeapSlice[] = [this.outageHeap, this.unsealedHeap];
  /** Les prises dont le rejeu n'a pas encore de sort connu (#26458). */
  private readonly holds = new Set<ReplayHold>();
  private readonly note = (eviction: BoundEviction): void => this.noteBoundEviction(eviction);
  private readonly metrics: Pick<DeliveryQueueSealMetrics, 'unsealed'>;
  private readonly heapAdmission: HeapAdmission;

  constructor(
    private cacheStore: CacheStore,
    private readonly sealer: DeliveryQueueSealer | null = null,
    options: RedisDeliveryQueueOptions = {},
  ) {
    this.metrics = options.metrics ?? processDeliveryQueueSealMetrics;
    const budget = new UnsealedRetentionBudget(options.unsealedBudget ?? DEFAULT_UNSEALED_BUDGET, () => this.unsealedQueue.values());
    this.heapAdmission = { soleInstance: options.soleInstance ?? UNVERIFIED_SOLE_INSTANCE, budget, metrics: this.metrics };
  }

  private getRedis(): Redis | null {
    return this.cacheStore.getNativeClient();
  }

  /**
   * #12822 — FAIL-CLOSED : une entrée à sceller qui ne se scelle pas ne va
   * JAMAIS dans Redis en clair. Le sceau couvre exactement le modèle de menace
   * d'une copie du magasin sans l'environnement de la passerelle — disque volé,
   * sauvegarde AOF fuitée —, et cette moitié-là ne bouge pas.
   *
   * #19827 — mais le refus décidait AUSSI d'une LIVRAISON, et c'est l'inversion
   * de la doctrine du drain quinze lignes plus bas : fail-CLOSED sur la preuve,
   * où un secret est en jeu ; fail-OPEN sur l'ABSENCE de preuve, où c'est une
   * livraison. Un échec de scellement n'est pas la preuve que ce contenu ne doit
   * pas voyager : c'est l'aveu qu'on n'a pas PU le sceller.
   *
   * CE QUI EST PERDU, EXACTEMENT, et il faut le dire juste parce que c'est ce
   * qui pèse dans l'arbitrage ci-dessous : **le REJEU**, pas le message. La
   * ligne `Message` est écrite par `saveMessage` AVANT tout éventail, et le
   * destinataire la relira en ouvrant la conversation — c'est la phrase que
   * #12822 écrivait déjà ici, et elle reste vraie. Ce que la destruction coûte
   * est l'arrivée de la bulle à la RECONNEXION, son accusé de remise, et la
   * traduction déjà calculée qui voyageait avec elle : aucun client ne relit
   * spontanément au reconnect — c'est la raison d'être de cette file
   * (`deliveryQueueSealing.ts`). Un incident de la base des clés rendait donc
   * muette, pour chaque absent, toute sa durée — un `logger.error` pour seule
   * trace.
   *
   * Le refus est donc CLASSÉ, et les deux verdicts n'envoient pas chercher au
   * même endroit :
   *
   * - `drop` — rien ne scellera jamais cette entrée DANS CE PROCESSUS : aucun
   *   sceau câblé, clé maîtresse absente ou erronée (le remède est une
   *   configuration et un redémarrage, qui vide le tas — la garder n'achèterait
   *   rien et retiendrait du clair pour rien), charge qui ne se sérialise pas ;
   * - `keep` — on n'a pas PU, maintenant : clé de conversation pas encore
   *   créée, base des clés injoignable, cause inconnue. L'entrée est gardée
   *   dans la tranche MÉMOIRE, telle quelle, et `enqueue` ne la pousse pas vers
   *   Redis. #19947 — seulement sous une instance unique ATTESTÉE : la garder
   *   suppose que la reconnexion tombe sur CE processus, et qu'il ne redémarre
   *   pas (`deliveryQueueHeapAdmission.ts`, `gatewayInstanceCensus.ts`).
   *
   * La classification est volontairement PLUS LARGE côté `drop` que celle du
   * drain (`isPermanentlyUnreadable`) : là-bas, garder ne coûte rien, l'entrée
   * étant déjà scellée ; ici, garder retient du clair dans le tas. Le tas n'est
   * pas persisté et vit dans l'environnement que le modèle de menace suppose
   * intact, mais ce n'est pas une raison d'y retenir ce qu'aucune attente ne
   * débloquera.
   */
  private async sealedForStorage(userId: string, entry: QueuedMessagePayload): Promise<SealVerdict> {
    const refuse = (reason: string, error?: unknown): SealVerdict => {
      const permanent = error === undefined || isPermanentlyUnsealable(error);
      if (!permanent) return { outcome: 'keep', entry, reason };
      logger.error('Offline entry of an at-rest conversation DROPPED: it can never be sealed', {
        userId, conversationId: entry.conversationId, messageId: entry.messageId, eventType: normalizedEventType(entry),
        reason, disposition: 'dropped',
      });
      this.metrics.unsealed('dropped_unsealable');
      return { outcome: 'drop' };
    };
    if (!this.sealer) return refuse('no-sealer');
    try {
      return { outcome: 'seal', entry: await this.sealer.seal(entry, userId) };
    } catch (error) {
      return refuse(error instanceof Error && 'code' in error ? String(error.code) : 'seal-failed', error);
    }
  }

  /**
   * Les entrées scellées sont rouvertes. Celle qui ne se rouvre pas n'est pas
   * rejouée : jetée si rien ne la rouvrira jamais, gardée pour une nouvelle
   * tentative sinon (#12822, M3) — telle qu'elle était stockée, scellée.
   */
  private async openedForReplay(userId: string, entries: QueuedMessagePayload[]): Promise<ReplayPlan> {
    if (!entries.some((entry) => entry.sealedPayload)) return { replay: entries, retry: [] };
    const outcomes = await Promise.all(entries.map(async (entry): Promise<{ replay?: QueuedMessagePayload; retry?: QueuedMessagePayload }> => {
      const { sealedPayload } = entry;
      if (!sealedPayload) return { replay: entry };
      try {
        if (!this.sealer) throw new Error('no-sealer');
        return { replay: await this.sealer.open({ ...entry, sealedPayload }, userId) };
      } catch (error) {
        const permanent = isPermanentlyUnreadable(error);
        logger.error(permanent
          ? 'Sealed offline entry dropped: it will never open'
          : 'Sealed offline entry kept for a later replay: it cannot be opened right now', {
          userId, conversationId: entry.conversationId, messageId: entry.messageId, eventType: normalizedEventType(entry),
          reason: error instanceof ServerAtRestUnreadableError ? error.reason : error instanceof Error && 'code' in error ? String(error.code) : 'open-failed',
        });
        return permanent ? {} : { retry: entry };
      }
    }));
    return {
      replay: outcomes.flatMap((outcome) => (outcome.replay ? [outcome.replay] : [])),
      retry: outcomes.flatMap((outcome) => (outcome.retry ? [outcome.retry] : [])),
    };
  }

  /**
   * #12822 (M3) — remet en file, scellées et à leur instant d'origine, les
   * entrées qu'un drain n'a pas pu rouvrir. Une entrée de plus de 48 h n'est
   * pas remise ; une entrée de même identité arrivée entre-temps l'emporte.
   */
  private async restoreForRetry(userId: string, entries: readonly QueuedMessagePayload[]): Promise<void> {
    const now = Date.now();
    const live = [...entries].filter((entry) => isStillLive(entry, now)).sort(byEnqueuedAt);
    if (live.length === 0) return;
    const redis = this.getRedis();
    if (redis) {
      try {
        const reply = readBoundedPushReply(await putBackInQueue(redis, userId, live));
        this.noteBoundEviction({
          scope: 'restore', slice: 'redis', bound: 'per-account', userId,
          destroyed: destroyedAtBound(reply.lengthAfterPush, DELIVERY_QUEUE_MAX_PER_USER), cap: DELIVERY_QUEUE_MAX_PER_USER,
        });
        return;
      } catch (error) {
        logger.warn('Redis restore failed, keeping the entries in memory', { userId, error });
      }
    }
    // Une remise ne porte que des entrées que Redis tenait déjà telles quelles
    // (scellées si elles l'étaient) : elle revient au repli de panne.
    restoreInHeap(this.outageHeap, userId, live, this.note);
  }

  /**
   * #26458 — rend une prise que son appareil n'a pas reçue. Chaque entrée
   * retourne D'OÙ ELLE VIENT : le clair gardé faute de sceau (`unsealed`) reste
   * dans le tas et n'atteint pas Redis.
   */
  private async putBack(userId: string, taken: TakenEntries, entries: readonly QueuedMessagePayload[]): Promise<void> {
    const now = Date.now();
    for (const heap of this.heaps) {
      const fromHeap = entries.filter((entry) => taken.heapOf.get(entry) === heap && isStillLive(entry, now));
      if (fromHeap.length > 0) restoreInHeap(heap, userId, fromHeap, this.note);
    }
    await this.restoreForRetry(userId, entries.filter((entry) => !taken.heapOf.has(entry)));
  }

  /**
   * L'UNIQUE site qui nomme une éviction au plafond (#18733).
   *
   * Les CINQ chemins qui en détruisent y passent — enfilage Redis, remise
   * Redis, et dans le tas (`deliveryQueueHeapSlice.ts`) l'enfilage, la remise
   * et l'éviction du compte le plus ancien, restée muette sur le volume
   * jusqu'à #19946 — et `destroyed <= 0 ⇒ silence` est donc tenu une fois :
   * le chemin nominal est le plus chaud du produit, et une trace par enfilage
   * serait pire que le silence qu'on vient de retirer. La garde de source de
   * `deliveryQueueHeapBudgets.test.ts` tombe si un sixième se tait.
   *
   * Le niveau est `warn` : chacun de ces chemins détruit du rejeu.
   */
  private noteBoundEviction(eviction: BoundEviction): void {
    if (eviction.destroyed <= 0) return;
    logger.warn('Delivery queue bound destroyed queued entries: they will never be replayed', { ...eviction });
  }

  async enqueue(userId: string, incoming: QueuedMessagePayload, options: DeliveryQueueEnqueueOptions = {}): Promise<void> {
    const verdict: SealVerdict = options.sealAtRest
      ? await this.sealedForStorage(userId, incoming)
      : { outcome: 'seal', entry: incoming };
    if (verdict.outcome === 'drop') return;
    const entry = verdict.entry;
    // #19827 — une entrée gardée faute de sceau est EN CLAIR : la tranche
    // durable lui est fermée, et c'est le `&&` ci-dessous qui le tient, pas un
    // commentaire. Redis est sauté MÊME EN PLEINE SANTÉ, et l'entrée tombe dans
    // la tranche mémoire, qui n'est jamais écrite sur disque et dont le drain,
    // la purge par message et le plafond s'occupent déjà.
    //
    // Elle n'en ressort pas non plus par la remise : `openedForReplay` ne classe
    // `retry` que des entrées scellées, et `putBack` rend chaque entrée au tas
    // d'où elle vient.
    const heapOnly = verdict.outcome === 'keep';
    const redis = heapOnly ? null : this.getRedis();
    const serialized = JSON.stringify(entry);
    if (verdict.outcome === 'keep' && !admittedToHeap(this.heapAdmission, {
      userId, entry, sealReason: verdict.reason, bytes: Buffer.byteLength(serialized, 'utf8'),
    })) return;
    const dedupId = entry.dedupKey ?? entry.messageId;

    if (redis) {
      try {
        // `carriesMessageText` décide de l'indexation, et c'est le MÊME
        // prédicat que la garde de vivacité du drain (#16685) : ce qui doit
        // être revérifié avant d'être REMIS est exactement ce qui doit pouvoir
        // être retrouvé pour être PURGÉ. Un second prédicat aurait divergé.
        const indexed = carriesMessageText(entry.eventType);
        const reply = readBoundedPushReply(await pushToQueue(redis, { userId, entry, serialized, indexed }));
        this.noteBoundEviction({
          scope: 'enqueue', slice: 'redis', bound: 'per-account', userId,
          destroyed: destroyedAtBound(reply.lengthAfterPush, DELIVERY_QUEUE_MAX_PER_USER), cap: DELIVERY_QUEUE_MAX_PER_USER,
        });
        if (reply.outcome === 0) {
          logger.debug('Delivery queue dedup: dedup id already queued', { userId, dedupId, messageId: entry.messageId });
        } else if (reply.outcome === 2) {
          logger.debug('Delivery queue supersede: mutable event re-pushed at tail', { userId, dedupId, messageId: entry.messageId, eventType: normalizedEventType(entry) });
        }
        return;
      } catch (error) {
        logger.warn('Redis enqueue failed, falling back to memory', { userId, error });
      }
    }

    // #19946 — chaque usage du tas a sa carte et son plafond : un incident
    // de la base des clés n'évince plus l'arriéré d'une panne Redis, ni
    // l'inverse.
    const outcome = putInHeap(heapOnly ? this.unsealedHeap : this.outageHeap, userId, entry, this.note);
    if (outcome === 'dedup') {
      logger.debug('Delivery queue dedup (memory): dedup id+eventType already queued', { userId, dedupId, eventType: normalizedEventType(entry) });
    } else if (outcome === 'supersede') {
      logger.debug('Delivery queue supersede (memory): mutable event replaced in place', { userId, dedupId, eventType: normalizedEventType(entry) });
    }
  }

  /**
   * Retire de la file TOUTE copie porteuse de texte d'un message, sur toutes
   * les files qui en gardaient une (#16706).
   *
   * ## Le défaut qu'elle ferme, et pourquoi il n'est pas celui de #16685
   *
   * #16685 a fermé la REMISE : le drain interroge la vivacité du message avant
   * d'émettre, donc un message brûlé, rappelé ou échu ne se rejoue plus. Il
   * n'avait rien changé au STOCKAGE, délibérément. Or
   * `enqueueForOfflineParticipants` écrit `payload: body` VERBATIM, et quand
   * `ExpiredMessagesCleanupService._burn` détruit la ligne — `content: ''`,
   * `encryptedContent: null`, `translations: null`, `metadata: null`, fichiers
   * supprimés — la copie enfilée RESTAIT, en clair, dans
   * `delivery:queue:<userId>` et dans les sauvegardes AOF de Redis, jusqu'au
   * prochain drain de ce destinataire ou à l'expiration du TTL : **48 h**.
   *
   * L'invariant que `_burn` revendique dans son propre commentaire — « le
   * contenu est détruit, c'est l'invariant qui compte » — tenait donc dans
   * Mongo et pas ici. Les conversations `server-at-rest` sont scellées à
   * l'enfilage (#12822) : ce sous-ensemble, et lui seul, était atténué.
   *
   * ## Ce qu'elle ne prétend PAS être
   *
   * Elle est best-effort, et les deux moitiés sont indépendantes PAR
   * CONSTRUCTION. Une entrée que l'index a perdue — Redis indisponible à
   * l'enfilage, repli mémoire, index expiré, entrée évincée par le `LTRIM` —
   * reste refusée à la remise par la garde du drain, qui ne lit que la base.
   * L'une empêche de GARDER, l'autre de REMETTRE, et aucune ne suppose l'autre :
   * c'est ce qui fait que l'échec de celle-ci n'ouvre pas de fuite de
   * livraison, et que l'échec de celle-là n'ouvre pas de fuite au repos.
   *
   * Elle ne touche pas non plus les familles sans texte. L'annonce de mort
   * (`deleted` / `expired`) qui DÉCLENCHE cette purge est elle-même en file pour
   * les mêmes destinataires : la purger retirerait le seul événement qui dit au
   * client de retirer la bulle, et l'absent garderait un message détruit affiché
   * pour toujours — le défaut EXACT que le cadrage de `carriesMessageText`
   * existe pour empêcher, rejoué à l'envers.
   *
   * Rend le nombre d'entrées effectivement retirées, les deux tranches
   * confondues.
   */
  async purgeMessage(messageId: string): Promise<number> {
    // La tranche MÉMOIRE d'abord, et sans condition : elle ne dépend pas de
    // Redis, c'est précisément là que vivent les entrées écrites PENDANT une
    // panne Redis, et un `return` anticipé sur `!redis` les laisserait derrière.
    let removed = this.purgeMemorySlice(messageId);

    const redis = this.getRedis();
    if (!redis) return removed + this.purgeHolds(messageId);

    const indexKey = messageIndexKey(messageId);
    try {
      const holders = await markDestroyed(redis, messageId);
      for (const holder of holders) {
        const key = queueKey(holder);
        const raw = await redis.lrange(key, 0, -1);
        const doomed = raw.filter((entry) => isTextBearingCopyOf(entry, messageId));
        if (doomed.length === 0) continue;
        // `PRUNE_STALE_LUA` retire par VALEUR BRUTE exacte, et c'est ce qui rend
        // la purge sûre contre la course que le commentaire de `DRAIN_LUA`
        // décrit : une entrée enfilée APRÈS notre `LRANGE` est une autre valeur,
        // donc jamais touchée. Un `DEL` + réécriture du reste perdrait ce qui est
        // arrivé entre la lecture et l'écriture — l'erreur que `cleanup()` a déjà
        // commise une fois.
        removed += await removeFromQueue(redis, key, doomed);
      }
      // `SREM` des porteurs TRAITÉS, et jamais `DEL` de la clé (#16706, cycle
      // 143 bis). L'enfilage et la purge ne sont pas ordonnés : une entrée qui
      // atterrit ENTRE le `smembers` ci-dessus et cette ligne verrait son membre
      // d'index effacé sans que son entrée ait été vue, et **plus aucune purge ne
      // pourrait jamais la retrouver** — le clair y resterait pour ses 48 h.
      //
      // C'est la course INVERSE de celle que `PRUNE_STALE_LUA` ferme (lui retire
      // par valeur brute exacte, donc ne touche jamais une entrée arrivée après
      // la lecture). Le commentaire d'origine ne nommait que celle-là, et en
      // concluait trop : fermer une course ne dit rien de sa symétrique.
      //
      // Un membre qui survit sans entrée ne coûte rien — la purge suivante fait
      // un `LRANGE`, ne trouve rien, et passe — et la clé expire de toute façon
      // avec son TTL. L'asymétrie des coûts décide : un membre de trop est
      // gratuit, un membre manquant est définitif.
      if (holders.length > 0) await redis.srem(indexKey, ...holders);
    } catch (error) {
      // Best-effort, comme tout ce module : la destruction en base a déjà eu
      // lieu, et la garde de vivacité du drain tient la remise. Lever ici
      // transformerait une suppression réussie en erreur rendue à l'appelant.
      logger.warn('Delivery queue purge failed for a destroyed message', { messageId, error });
    }

    return removed + this.purgeHolds(messageId);
  }

  /**
   * #26458 — les entrées en cours de rejeu ne sont plus ni dans Redis, ni dans
   * le tas : sans ce balayage, une prise rendue ramènerait le texte détruit.
   * En DERNIER : la réponse d'un drain parti avant nos lectures est alors arrivée.
   * Et le tas se relit : une prise rendue pendant ces lectures y est revenue.
   */
  private purgeHolds(messageId: string): number {
    const held = [...this.holds].reduce((removed, hold) => removed + hold.forget((entry) => isTextOf(entry, messageId)), 0);
    return held + this.purgeMemorySlice(messageId);
  }

  /**
   * La tranche en mémoire, balayée par USAGE et non par index : elle ne porte
   * aucune clé Redis, donc l'index inverse ne la désigne pas. Son coût est borné
   * par `HEAP_MAX_ACCOUNTS` × `HEAP_MAX_PER_ACCOUNT` et par usage. Elle se peuple
   * pendant une panne Redis, et — depuis #19827 — quand un scellement a échoué
   * pour une cause transitoire : ce balayage est alors le SEUL qui retire le
   * clair d'un message détruit, puisque l'index inverse ne désigne pas le tas.
   */
  private purgeMemorySlice(messageId: string): number {
    return sweepHeap(this.heaps, (entry) => isTextOf(entry, messageId));
  }

  /**
   * Retire et rend la file d'un compte. Avec `hold`, les entrées retirées y
   * restent jusqu'à ce que l'appelant sache si l'appareil les a reçues ; sans
   * lui, le retrait est définitif.
   */
  async drain(userId: string, hold?: ReplayHold): Promise<QueuedMessagePayload[]> {
    const taken = await this.drainStored(userId);
    if (hold && taken.entries.length > 0) {
      hold.keep(taken.entries, (entries) => this.putBack(userId, taken, entries), () => this.holds.delete(hold));
      this.holds.add(hold);
    }
    const { replay, retry } = await this.openedForReplay(userId, taken.entries);
    if (retry.length > 0) {
      hold?.forget((entry) => retry.includes(entry));
      await this.restoreForRetry(userId, retry);
    }
    return replay;
  }

  private async drainStored(userId: string): Promise<TakenEntries> {
    const redis = this.getRedis();

    // Entries stashed here were queued during a transient Redis outage before
    // it recovered, ou gardées en clair faute de sceau (#19827), Redis sain.
    // Pulled out up front so they're never orphaned: without this,
    // a Redis-reachable drain() would return only the Redis-backed entries and
    // silently leave these sitting in memory forever (see enqueue()'s fallback).
    // Their FIFO position relative to Redis-backed entries is resolved by
    // `byEnqueuedAt` below, not by concatenation order — a mid-sequence blip can
    // leave a memory entry NEWER than a Redis one (e.g. an edit that fell back
    // to memory after its `new` reached Redis).
    const heapOf = new Map(this.heaps.flatMap((heap) =>
      takeFromHeap([heap], userId).map((entry): [QueuedMessagePayload, HeapSlice] => [entry, heap])));
    const memoryEntries = [...heapOf.keys()];

    if (redis) {
      try {
        const rawEntries = await takeWholeQueue(redis, userId);

        const redisEntries = !Array.isArray(rawEntries) ? [] : parseRawEntries(rawEntries as string[], userId, 'drain');
        return { entries: collapseCrossSliceDuplicates([...memoryEntries, ...redisEntries].sort(byEnqueuedAt)), heapOf };
      } catch (error) {
        logger.warn('Redis drain failed, falling back to memory', { userId, error });
      }
    }

    // Sort by enqueuedAt for the same reason the Redis-backed path does (line
    // above): a mutable event superseded in place (see enqueue()) keeps its
    // original, earlier array slot but carries a NEWER enqueuedAt, so raw array
    // order can disagree with chronological order. Returning unsorted here would
    // replay a re-added reaction (or a later edit) BEFORE an intervening remove,
    // converging the reconnecting offline user to a state the sender never had.
    // Le tas a DEUX cartes depuis #19946 : une même identité peut vivre dans
    // chacune (scellée au repli, puis gardée en clair), d'où le même repli.
    return { entries: collapseCrossSliceDuplicates([...memoryEntries].sort(byEnqueuedAt)), heapOf };
  }

  async size(userId: string): Promise<number> {
    const redis = this.getRedis();
    const memoryCount = countInHeap(this.heaps, userId);

    if (redis) {
      try {
        // Add the in-process slice: entries stashed there during a transient
        // Redis outage — ou gardées faute de sceau (#19827) — are still pending
        // until drain() replays them (drain merges both slices). Returning llen
        // alone would under-report the true backlog.
        return (await redis.llen(queueKey(userId))) + memoryCount;
      } catch (error) {
        logger.warn('Redis size failed, falling back to memory', { userId, error });
      }
    }

    return memoryCount;
  }

  async cleanup(): Promise<number> {
    const cutoff = Date.now() - DELIVERY_QUEUE_TTL_SECONDS * 1000;
    const redis = this.getRedis();
    let totalRemoved = 0;

    if (redis) {
      try {
        let cursor = '0';
        do {
          const [nextCursor, keys] = await redis.scan(
            cursor, 'MATCH', `${DELIVERY_QUEUE_PREFIX}*`, 'COUNT', 100
          );
          cursor = nextCursor;

          for (const key of keys) {
            const entries = await redis.lrange(key, 0, -1);
            const stale = entries.filter(raw => {
              try {
                const parsed = JSON.parse(raw) as QueuedMessagePayload;
                return isPastRetention(parsed, cutoff);
              } catch {
                logger.error('RedisDeliveryQueue: malformed entry in cleanup, dropping', { key, length: raw.length });
                return true;
              }
            });

            if (stale.length > 0) {
              totalRemoved += await removeFromQueue(redis, key, stale);
            }
          }
        } while (cursor !== '0');
      } catch (error) {
        logger.warn('Redis cleanup failed, falling back to memory', { error });
      }
    }

    // Always sweep the in-process slice too, regardless of Redis reachability:
    // entries land here during a transient Redis outage — ou faute de sceau
    // (#19827), Redis sain — and must still expire
    // on schedule even after Redis recovers (drain() reads both, but cleanup
    // must not let them sit unbounded until then).
    // Le MÊME prédicat que la branche Redis. Il rendait déjà le bon verdict
    // ici, mais par accident de la négation (`NaN > cutoff` est faux, donc
    // l'entrée n'était pas gardée) : un jour où quelqu'un inverse le test
    // pour le lire plus facilement, le défaut revient en silence.
    totalRemoved += sweepHeap(this.heaps, (entry) => isPastRetention(entry, cutoff));

    return totalRemoved;
  }
}
