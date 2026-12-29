package me.meeshy.sdk.outbox

import kotlinx.serialization.decodeFromString
import androidx.room.withTransaction
import kotlinx.coroutines.channels.BufferOverflow
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.channels.awaitClose
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.callbackFlow
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.map
import me.meeshy.core.database.MeeshyDatabase
import me.meeshy.core.database.dao.OutboxDao
import me.meeshy.core.database.entity.OutboxEntity
import me.meeshy.sdk.media.MediaDeadEnd
import me.meeshy.sdk.model.ObjectIdGuard
import me.meeshy.sdk.session.AccountClosedException
import me.meeshy.sdk.session.AccountFence
import me.meeshy.sdk.session.AccountTicket
import javax.inject.Inject
import javax.inject.Singleton

/**
 * The durable offline-mutation queue (ARCHITECTURE.md §5; ADR-006).
 *
 * Enqueue applies in-queue coalescing transactionally; delivery itself is the
 * `WorkManager` flusher's job. Per-`cmid` outcomes drive optimistic rollback.
 */
@Singleton
class OutboxRepository @Inject constructor(
    private val database: MeeshyDatabase,
    private val outboxDao: OutboxDao,
    private val ownerSource: OutboxOwnerSource = OutboxOwnerSource { null },
    private val fence: AccountFence? = null,
    /** What neither collector removes, past its window ([collectExhausted], [purgeDiscardableTerminalRows]). */
    private val terminalHold: OutboxTerminalHold = OutboxTerminalHold.None,
) {
    private val _outcomes = MutableSharedFlow<OutboxOutcome>(extraBufferCapacity = 128)

    /** Per-`cmid` delivery outcomes — drives optimistic rollback in the UI. */
    val outcomes: SharedFlow<OutboxOutcome> = _outcomes.asSharedFlow()

    private val _enqueued = MutableSharedFlow<Unit>(extraBufferCapacity = 1, onBufferOverflow = BufferOverflow.DROP_OLDEST)

    /** Ticks on every [enqueue] — the trigger that wakes the flusher (debounced by `OutboxDrainTriggers`). */
    val enqueued: SharedFlow<Unit> = _enqueued.asSharedFlow()

    private val registry = OutboxOutcomeRegistry()

    /**
     * L'issue terminale de [cmid] : émise une fois, puis le flux se termine. Un abonné qui arrive APRÈS la livraison la reçoit
     * encore (tombstones FIFO bornés) ; annuler un observateur ne retire que le sien. Une mutation retirée sans issue
     * ([cancelPendingSend], [clearSendMessageRow], [discard]) termine le flux à vide.
     */
    fun outcomeFor(cmid: String): Flow<OutboxOutcome> = callbackFlow {
        val observer = OutboxOutcomeRegistry.Observer(
            onOutcome = { trySend(it); close() },
            onEnd = { close() },
        )
        when (val subscription = registry.subscribe(cmid, observer)) {
            is OutboxOutcomeRegistry.Subscription.Fired -> {
                trySend(subscription.outcome)
                close()
                awaitClose()
            }
            is OutboxOutcomeRegistry.Subscription.Registered -> awaitClose { registry.drop(cmid, subscription.token) }
        }
    }

    /** Observes the whole queue (oldest first) — for a failed-message / pending UI. */
    fun observeAll(): Flow<List<OutboxEntity>> = outboxDao.observeAll()

    /**
     * Enqueues [mutation], coalescing it against the pending lane.
     *
     * The row belongs to the account of [ticket] — the account the user acted under, taken when the write began
     * (#13555). Once that account has closed ([AccountFence.close]) the row is never written: [AccountClosedException]
     * instead, so a write begun under A and finished after B signed in can never leave as B.
     *
     * @return the persisted row's `cmid`, or `null` if it annihilated existing rows.
     */
    suspend fun enqueue(mutation: OutboxMutation, ticket: AccountTicket? = null): String? =
        when (val result = tryEnqueue(mutation, ticket)) {
            is OutboxEnqueueResult.Accepted -> result.cmid
            OutboxEnqueueResult.Annihilated -> null
            is OutboxEnqueueResult.QueueFull -> null
        }

    /**
     * [enqueue] avec un résultat qui dit POURQUOI rien n'est en file : au plafond ([OutboxCapacity.MAX_ROWS]) la mutation est
     * refusée ([OutboxEnqueueResult.QueueFull]) et son `cmid` reçoit l'issue [OutboxOutcome.Exhausted] — le retour arrière
     * optimiste de l'appelant se déclenche, jamais d'éviction silencieuse d'une ligne déjà promise. Un remplacement ou une
     * annulation ne fait pas grossir la file : jamais refusé.
     */
    suspend fun tryEnqueue(mutation: OutboxMutation, ticket: AccountTicket? = null): OutboxEnqueueResult {
        val written = if (fence == null) {
            write(mutation.toEntity(now(), ticket?.ownerId ?: ownerSource.currentOwnerId()))
        } else {
            val owner = ticket ?: fence.currentTicket()
            fence.commit(owner) { write(mutation.toEntity(now(), owner.ownerId)) } ?: throw AccountClosedException()
        }
        val decision = when (written) {
            is Written.Refused -> {
                emit(OutboxOutcome.Exhausted(mutation.cmid, OutboxCapacity.REASON_QUEUE_FULL))
                return OutboxEnqueueResult.QueueFull(written.rowCount, OutboxCapacity.MAX_ROWS)
            }
            is Written.Applied -> written.decision
        }
        _enqueued.tryEmit(Unit)
        return when (decision) {
            is CoalesceDecision.Enqueue -> OutboxEnqueueResult.Accepted(decision.row.cmid)
            is CoalesceDecision.Replace -> {
                decision.supersededCmids.forEach { emit(OutboxOutcome.Superseded(it)) }
                OutboxEnqueueResult.Accepted(decision.row.cmid)
            }
            is CoalesceDecision.Annihilate -> {
                decision.cancelledCmids.forEach { emit(OutboxOutcome.Cancelled(it)) }
                OutboxEnqueueResult.Annihilated
            }
        }
    }

    /** Le remplissage de la file, live : l'UI prévient dès [OutboxCapacityState.NEAR_CAPACITY]. */
    fun observeCapacity(): Flow<OutboxCapacityState> =
        outboxDao.observeCount().map(OutboxCapacity::stateFor).distinctUntilChanged()

    /**
     * Rows of one lane the drainer may attempt NOW, oldest first: not exhausted, and not
     * [held][OutboxLocalTargets] behind a local id. A held row is invisible here — it is neither
     * sent to a route that cannot address it nor charged an attempt — but remains owed
     * ([hasDeliverable]) until [resolveLocalId] gives it the server's id.
     */
    suspend fun deliverable(lane: String): List<OutboxEntity> =
        outboxDao.deliverableForLane(lane).filterNot { OutboxLocalTargets.isHeld(it) }

    /**
     * The local id [localId] (`cid_`, `cmid_`, `pending_`) now has its server id: every still
     * `PENDING` row that was waiting on it is re-addressed to [serverId] and becomes deliverable
     * with its attempt budget untouched. The graft is a transaction, so the drainer never reads
     * a half-rewritten queue.
     *
     * Refused (returns 0, nothing written) unless [localId] is a local id and [serverId] a real
     * ObjectId — a "resolution" to another local id would only move the problem.
     *
     * @return how many rows were re-addressed.
     */
    suspend fun resolveLocalId(localId: String, serverId: String): Int {
        if (!ObjectIdGuard.isLocalId(localId) || !ObjectIdGuard.isValid(serverId)) return 0
        return database.withTransaction {
            val waiting = outboxDao.byState(OutboxState.PENDING.name).filter { it.targetId == localId }
            val at = now()
            waiting.forEach { outboxDao.upsert(it.copy(targetId = serverId, updatedAt = at)) }
            waiting.size
        }
    }

    /**
     * The local entity [localId] will never exist server-side (its publish was discarded or
     * gave up): the `PENDING` rows still waiting on it can never be delivered, so they leave the
     * queue instead of waiting forever. Each is signalled [OutboxOutcome.Cancelled] so the
     * optimistic flip that enqueued it rolls back.
     *
     * @return how many rows were cancelled.
     */
    suspend fun cancelHeldFor(localId: String): Int {
        if (!ObjectIdGuard.isLocalId(localId)) return 0
        val cancelled = database.withTransaction {
            val waiting = outboxDao.byState(OutboxState.PENDING.name)
                .filter { it.targetId == localId && OutboxLocalTargets.isHeld(it) }
            outboxDao.deleteAll(waiting.map { it.cmid })
            waiting.map { it.cmid }
        }
        cancelled.forEach { emit(OutboxOutcome.Cancelled(it)) }
        return cancelled.size
    }

    /**
     * Whether this device still owes the server a [kind] write on [lane] — enqueued and
     * neither delivered (a delivered row is deleted) nor exhausted.
     *
     * Read by anything that would otherwise fold a SERVER value onto a device-local store:
     * a `true` here means the local copy is NEWER than what a read would return, and
     * overwriting it would silently revert the user's own change. See
     * `PreferencesSyncCoordinator`.
     */
    suspend fun hasDeliverable(lane: String, kind: OutboxKind): Boolean =
        outboxDao.hasDeliverableOfKind(lane, kind.name)

    /**
     * Distinct per-conversation message lanes ([OutboxLanes.forMessage]) currently holding at
     * least one non-exhausted row, oldest-holding-lane first. [OutboxFlushWorker] discovers
     * which dynamic lanes to drain from this on every pass — a lane's concrete id is only known
     * at enqueue time, unlike [OutboxLaneMap.sharedDrainLanes]'s fixed shared lanes.
     */
    suspend fun activeMessageLanes(): List<String> = outboxDao.activeMessageLanes()

    /**
     * Current [OutboxState] of [cmid], or `null` when the row is gone (delivered
     * and deleted, or discarded). Used by the drainer to resolve a `dependsOn`
     * gate across lanes — a prerequisite need not share the dependent's lane.
     */
    suspend fun stateOf(cmid: String): OutboxState? = outboxDao.find(cmid)?.stateEnum

    private val live = LiveSends()

    /**
     * #14697 — [pass] runs with [cmid] held LIVE in this process: a concurrent flush pass's [recoverInflight] leaves it alone,
     * so sending another message during a long upload never restarts that upload. `null` when another pass holds it.
     *
     * #26580 — the hold lasts until the outcome is WRITTEN, not only until the request returns: nobody else reserves the row in
     * between, so a row found `INFLIGHT` under it is still the one [reserve] gave this pass. Whatever changed it meanwhile (a
     * cut, a new try, a removal) took that state away, and the failure of the old request no longer concerns it.
     */
    suspend fun <T : Any> sendingLive(cmid: String, pass: suspend () -> T): T? = live.hold(cmid, pass)

    /**
     * #26656 — [send] is ONE request that carries, besides its own piece, those of [cmids] it is given: the rows no pass holds that
     * still wait once held (another pass may have delivered one since the caller read it). Until that request ends — landed, failed
     * or cut — [sendingLive] makes any other pass wait for them, so no piece leaves twice. They stay `PENDING` meanwhile: each row
     * is still reserved and settled in its own turn, and nothing has to be given back after a cancellation or a crash.
     */
    suspend fun <T> takingAlong(cmids: List<String>, send: suspend (taken: Set<String>) -> T): T =
        live.holdAlong(cmids) { held ->
            val waiting = outboxDao.findAll(held).filter { it.stateEnum == OutboxState.PENDING && it.cancelRequestedAt == null }
            send(waiting.map { it.cmid }.toSet())
        }

    /**
     * #26580 — [send] is the request of the upload [cmid]: removing its row ([discard], the bubble that waited for it) stops it, so
     * a piece the person took back does not go on leaving. `null` when that happened, or when the row was gone already.
     */
    suspend fun <T : Any> uploading(cmid: String, send: suspend () -> T): T? =
        live.request(cmid) { outboxDao.find(cmid)?.let { send() } }

    /**
     * #15677 — a pass sends [cmid] only once it RESERVED it ([OutboxDao.claimPending]): two overlapping passes that both read the
     * row `PENDING` reduce to one send. #15541 — the row must also be DUE at [at] (the drainer's clock): a pass whose snapshot
     * predates another pass's failed attempt does not send the row again past its backoff — a 44 MB video is uploaded once.
     *
     * @return the row as reserved, or `null` when it is not this pass's to send.
     */
    suspend fun reserve(cmid: String, at: Long = now()): OutboxEntity? =
        if (outboxDao.claimPending(cmid, at) == 1) outboxDao.find(cmid) else null

    /**
     * #26656 — the pass that reserved [cmid] was cut before it could write an outcome: the row waits again at once, no attempt
     * charged and its schedule untouched, instead of staying `INFLIGHT` until [STALE_INFLIGHT_MS]. A row whose outcome was written
     * (delivered, put off, given up) is left as it is. Only the pass that holds the row live ([sendingLive]) may call it.
     */
    suspend fun giveBack(cmid: String): Boolean = outboxDao.releaseInflight(cmid, now()) == 1

    suspend fun markInflight(cmid: String) {
        val row = outboxDao.find(cmid) ?: return
        outboxDao.updateState(cmid, OutboxState.INFLIGHT.name, row.attempts, now())
    }

    /** A successful delivery removes the row and signals [OutboxOutcome.Succeeded]. */
    suspend fun markSucceeded(cmid: String) {
        outboxDao.deleteAll(listOf(cmid))
        emit(OutboxOutcome.Succeeded(cmid))
    }

    /**
     * Records a failed attempt: back to `PENDING` for another try, or `EXHAUSTED`
     * (with an [OutboxOutcome.Exhausted] signal) once [MAX_ATTEMPTS] is reached. With [onlyIfHeld], a pass writes the failure of
     * its own request: `null`, and nothing written, when the row is no longer the one it reserved ([sendingLive], #26580).
     */
    suspend fun markFailed(cmid: String, reason: String? = null, backoffMs: Long = 0L, onlyIfHeld: Boolean = false): OutboxState? {
        val state = database.withTransaction { markFailedInTransaction(cmid, reason, backoffMs, onlyIfHeld) }
        if (state == OutboxState.EXHAUSTED) emit(OutboxOutcome.Exhausted(cmid, "Exceeded $MAX_ATTEMPTS delivery attempts"))
        return state
    }

    /** #15541 — `PENDING` and its backoff land TOGETHER: no overlapping claim slips between the two writes. */
    private suspend fun markFailedInTransaction(cmid: String, reason: String?, backoffMs: Long, onlyIfHeld: Boolean): OutboxState? {
        val row = outboxDao.find(cmid)
        if (onlyIfHeld && !row.isInflight) return null
        if (row == null) return OutboxState.PENDING
        val attempts = row.attempts + 1
        return if (attempts >= MAX_ATTEMPTS) {
            outboxDao.updateState(cmid, OutboxState.EXHAUSTED.name, attempts, now())
            OutboxState.EXHAUSTED
        } else {
            outboxDao.updateState(cmid, OutboxState.PENDING.name, attempts, now())
            reason?.let { outboxDao.recordError(cmid, it, now()) }
            if (backoffMs > 0L) outboxDao.scheduleNext(cmid, now() + backoffMs, now())
            OutboxState.PENDING
        }
    }

    /**
     * The transport failed (connection, DNS, timeout): back to `PENDING` WITHOUT charging an attempt, held back for
     * [backoffMs] on its own row — a network outage of a few minutes exhausts nothing. `false`: the row is no longer the one
     * the failed pass reserved ([sendingLive], #26580), nothing is written.
     */
    suspend fun markTransportFailed(cmid: String, reason: String, backoffMs: Long): Boolean = database.withTransaction {
        val row = outboxDao.find(cmid)
        if (row == null || !row.isInflight) return@withTransaction false
        val at = now()
        outboxDao.updateState(cmid, OutboxState.PENDING.name, row.attempts, at)
        outboxDao.recordError(cmid, reason, at)
        outboxDao.scheduleNext(cmid, at + backoffMs, at)
        true
    }

    /** The earliest `nextAttemptAt` of a `PENDING` row, or `null` when no row is held back. */
    suspend fun earliestScheduledAttempt(): Long? = outboxDao.earliestScheduledAttempt()

    /** Whether any row still waits for delivery (`PENDING` or `INFLIGHT`) — the network gate's « is there work ». */
    suspend fun hasWork(): Boolean = outboxDao.hasWork()

    /**
     * A permanent (non-retryable) failure — exhaust immediately, ignoring the attempt count. The state and its [reason] land
     * TOGETHER: who watches the queue never sees one without the other. With [onlyIfHeld], as for [markFailed].
     *
     * @return `false` when nothing was written: the row is gone, or no longer the one the failed pass reserved.
     */
    suspend fun markExhausted(cmid: String, reason: String, onlyIfHeld: Boolean = false): Boolean {
        val isMarked = database.withTransaction {
            val row = outboxDao.find(cmid)
            if (row == null || (onlyIfHeld && !row.isInflight)) return@withTransaction false
            outboxDao.updateState(cmid, OutboxState.EXHAUSTED.name, row.attempts, now())
            outboxDao.recordError(cmid, reason, now())
            true
        }
        if (isMarked) emit(OutboxOutcome.Exhausted(cmid, reason))
        return isMarked
    }

    /**
     * A row whose payload cannot be decoded: it would fail identically forever, so it leaves the
     * queue after the [OutboxOutcome.Exhausted] outcome is published (the optimistic effect rolls
     * back from that signal) — never replayed in a loop, never kept as a dead row.
     */
    suspend fun discardUnreadable(cmid: String, reason: String) {
        outboxDao.deleteAll(listOf(cmid))
        emit(OutboxOutcome.Exhausted(cmid, reason))
    }

    /**
     * A deferred row (its transfer origin is not delivered yet) waits without being charged an
     * attempt. The wait clock starts at the first deferral and is kept across later ones.
     *
     * @return `true` while the row may keep waiting, `false` once [maxWaitMs] is exceeded and the
     *   row has been exhausted. With [onlyIfHeld] (a deferral the request itself asked for), a row the pass no longer holds is
     *   left as it is, and waits for the next pass.
     */
    suspend fun defer(cmid: String, reason: String, retryAfterMs: Long, maxWaitMs: Long, onlyIfHeld: Boolean = false): Boolean {
        val waits = database.withTransaction {
            val row = outboxDao.find(cmid)
            if (onlyIfHeld && !row.isInflight) return@withTransaction true
            if (row == null) return@withTransaction false
            val at = now()
            val since = row.waitingSince ?: at
            if (at - since > maxWaitMs) return@withTransaction null
            outboxDao.defer(cmid, nextAttemptAt = at + retryAfterMs, waitingSince = since, now = at)
            outboxDao.recordError(cmid, reason, at)
            true
        }
        if (waits == null) markExhausted(cmid, "Deferred too long: $reason", onlyIfHeld)
        return waits == true
    }

    /**
     * #13820 — the message lane [lane] waits for its conversation's mode behind [cmid]: every row not waiting yet waits since
     * [cmid] does (or since it was queued, if later), so N queued messages fail together, never one bound after the other.
     */
    suspend fun waitBehind(lane: String, cmid: String, reason: String) {
        val since = outboxDao.find(cmid)?.waitingSince ?: now()
        outboxDao.waitBehind(lane, cmid, since, reason, now())
    }

    /** #13820 — [cmid] waited for its conversation's mode ([reason]) and is now admitted: the wait starts over next time. */
    suspend fun endWait(cmid: String, reason: String) {
        outboxDao.endWait(cmid, reason, now())
    }

    /**
     * Reclaims rows left `INFLIGHT` for longer than [staleAfterMs] (a worker killed mid-send). A row a live pass of this
     * process is still sending ([sendingLive]) is not stale however long it takes (#15541): a slow 44 MB upload is never
     * put back in the queue for another pass to send again.
     */
    suspend fun reclaimStaleInflight(staleAfterMs: Long = STALE_INFLIGHT_MS): Int {
        val at = now()
        return outboxDao.reclaimStaleInflightExcept(live.cmids, staleBefore = at - staleAfterMs, now = at)
    }

    /** Grave [payload] sur la ligne [cmid] : ce qu'une tentative a déjà acquis (pièces téléversées) survit au rejeu. */
    suspend fun rewritePayload(cmid: String, payload: String) = outboxDao.updatePayload(cmid, payload, now())

    /** Whether a [kind] row anchored on [anchor] is still on its way (exhausted rows do not count). */
    suspend fun hasUnsentRow(kind: OutboxKind, anchor: String): Boolean =
        outboxDao.hasUnsentRow(kind.name, anchor)

    /** One-shot twin of [observePendingTargets] : les ancres qui doivent encore une ecriture de l'un des [kinds], maintenant. */
    suspend fun pendingTargets(vararg kinds: OutboxKind): Set<String> =
        outboxDao.pendingTargets(kinds.map { it.name }).toSet()

    /**
     * The anchors (`targetId`) that still owe the server a write of one of [kinds], live. A row
     * leaves the set the instant it is delivered (the row is deleted) or gives up (exhausted).
     * Emits only on a real change of the set.
     */
    fun observePendingTargets(vararg kinds: OutboxKind): Flow<Set<String>> =
        outboxDao.observePendingTargets(kinds.map { it.name })
            .map { it.toSet() }
            .distinctUntilChanged()

    /** La file vue par la notification d'envoi : types et prérequis seulement, sans les `payload`. */
    fun observeActivityItems(): Flow<List<me.meeshy.sdk.model.ongoing.OutboxActivityItem>> =
        outboxDao.observeAll().map(OutboxActivityProjection::project).distinctUntilChanged()

    /** Rows the "Synchronisation…" indicator counts, live. */
    fun observeSyncIndicatorCount(): Flow<Int> =
        outboxDao.observeActiveCount(OutboxKindCatalog.syncIndicatorExcludedDiskValues)

    /** Head of the queue for the sync pill, capped at [TOP_OF_QUEUE_LIMIT]. */
    fun observeTopOfQueue(): Flow<List<OutboxEntity>> =
        outboxDao.observeTop(OutboxKindCatalog.syncIndicatorExcludedDiskValues, TOP_OF_QUEUE_LIMIT)

    /** La tête de file projetée pour la pastille ([toUiItem]) : un genre inconnu d'un build plus récent est ignoré. */
    fun observeUiItems(): Flow<List<me.meeshy.sdk.model.sync.OutboxUiItem>> =
        observeTopOfQueue().map { rows -> rows.mapNotNull { it.toUiItem() } }.distinctUntilChanged()

    /**
     * Garbage-collects rows that gave up more than [olderThanMs] ago, but only the kinds whose
     * terminal rows are [disposable][OutboxKindMeta.terminalDisposable] — a failed send that still
     * carries the user's text is kept — and never a row the [terminalHold] holds (audit 3, constat 2: the daily
     * pass removed from its eighth day the unsettled refusal the boot recovery holds thirty).
     *
     * @return how many rows were removed.
     */
    suspend fun collectExhausted(olderThanMs: Long = EXHAUSTED_RETENTION_MS): Int {
        val at = now()
        val doomed = outboxDao.exhaustedOlderThan(at - olderThanMs)
            .filter { it.kind in OutboxKindCatalog.terminalDisposableDiskValues && !terminalHold.holds(it, at) }
            .map { it.cmid }
        if (doomed.isNotEmpty()) outboxDao.deleteAll(doomed)
        return doomed.size
    }

    /**
     * Revives an `EXHAUSTED` row for a user-initiated retry: back to `PENDING`
     * with a fresh attempt budget and a clean schedule. An ownerless row (queued before
     * authorship existed) is adopted by the signed-in account. Returns `false` when the row no longer exists.
     *
     * The row shows as `PENDING` only once ALL of this is done, the old outcome forgotten included: a watcher may fail it
     * again at once ([me.meeshy.sdk.media.HeldUploadGuard]), and nothing of that new failure is erased afterwards.
     */
    suspend fun retry(cmid: String): Boolean = database.withTransaction {
        if (outboxDao.find(cmid) == null) return@withTransaction false
        val at = now()
        outboxDao.updateState(cmid, OutboxState.PENDING.name, 0, at)
        outboxDao.resetSchedule(cmid)
        ownerSource.currentOwnerId()?.let { outboxDao.claimIfOwnerless(cmid, it, at) }
        registry.forget(cmid)
        true
    }

    /**
     * Relance la bulle en échec [cmid] (miroir d'iOS `retryItem`) : sa ligne et ses téléversements `EXHAUSTED` repartent avec
     * un budget d'essais neuf. `false` quand la ligne n'existe plus.
     */
    suspend fun retryByClientMessageId(cmid: String): Boolean = retryWithPrerequisites(cmid)

    /**
     * Relance TOUS les échecs du compte connecté (et les lignes sans auteur, que `retry` adopte), sauf ceux que rejouer
     * échouerait à l'identique : un média perdu, refusé par le serveur, ou dont la position n'a pas pu être retirée. Un échec d'un AUTRE compte reste
     * tel quel, il repartira quand ce compte reviendra.
     *
     * @return les `cmid` relancés, le plus ancien d'abord.
     */
    suspend fun retryAll(): List<String> {
        val owner = ownerSource.currentOwnerId()
        val failed = outboxDao.byState(OutboxState.EXHAUSTED.name)
            .filter { it.ownerId == null || owner == null || it.ownerId == owner }
            .filterNot { MediaDeadEnd.isReason(it.lastError) }
        return failed.filter { retry(it.cmid) }.map { it.cmid }
    }

    /**
     * L'utilisateur annule l'envoi EN ATTENTE [cmid] : sa ligne `PENDING` disparaît, ainsi que ses téléversements
     * que plus aucune ligne n'attend. Une ligne déjà en vol n'est pas touchée (sa requête est partie). Les observateurs de
     * l'issue se terminent à vide : un envoi annulé n'en publiera jamais. La ligne optimiste de la bulle se retire côté
     * `MessageSendCoordinator.cancelPendingSend`. [onUploadDropped] reçoit chaque téléversement retiré, une fois la file à
     * jour : ses octets, que la file ne connaît pas, partent tout de suite aussi, et sa requête en cours s'arrête (#26580).
     *
     * @return `true` quand une ligne a été retirée.
     */
    suspend fun cancelPendingSend(cmid: String, onUploadDropped: suspend (String) -> Unit = {}): Boolean {
        val dropped = database.withTransaction {
            val row = outboxDao.find(cmid)
            if (row == null || row.state != OutboxState.PENDING.name || !isSendRow(row)) null else dropSend(cmid, row)
        }
        registry.end(cmid)
        dropped?.forEach { forgetUpload(it, onUploadDropped) }
        return dropped != null
    }

    /**
     * Retire la ligne d'envoi [cmid] quel que soit son état SAUF en vol — celle d'un envoi échoué ou épuisé que
     * [cancelPendingSend] (volontairement limité à `PENDING`) ne peut pas atteindre — et ses téléversements, que plus rien
     * n'attend. Sans ligne d'envoi, ceux qui nomment encore la bulle partent quand même. [onUploadDropped] : voir
     * [cancelPendingSend].
     */
    suspend fun clearSendMessageRow(cmid: String, onUploadDropped: suspend (String) -> Unit = {}) {
        val dropped = database.withTransaction {
            val row = outboxDao.find(cmid)
            if (row != null && (row.isInflight || !isSendRow(row))) emptyList() else dropSend(cmid, row)
        }
        registry.end(cmid)
        dropped.forEach { forgetUpload(it, onUploadDropped) }
    }

    /** Dans la transaction de l'appelant : la ligne d'envoi part, et les téléversements qu'elle seule attendait. */
    private suspend fun dropSend(cmid: String, row: OutboxEntity?): List<String> {
        if (row != null) outboxDao.deleteAll(listOf(cmid))
        val uploads = OutboxDependencyKey.decode(row?.dependsOn) + uploadsOfMessage(cmid).map { it.cmid }
        return uploads.distinct().filter { isOrphanedUpload(it) }.also { outboxDao.deleteAll(it) }
    }

    private suspend fun forgetUpload(cmid: String, onUploadDropped: suspend (String) -> Unit) {
        live.cut(cmid)
        registry.end(cmid)
        onUploadDropped(cmid)
    }

    private fun isSendRow(row: OutboxEntity): Boolean =
        row.kind == OutboxKind.SEND_MESSAGE.name || row.kind == OutboxKind.SEND_E2EE_MESSAGE.name

    /** Un téléversement que plus aucune ligne n'attend, quel que soit son état : en échec ou en vol, sa bulle n'est plus là (#26580). */
    private suspend fun isOrphanedUpload(cmid: String): Boolean =
        outboxDao.find(cmid)?.kind == OutboxKind.UPLOAD_MEDIA.name &&
            outboxDao.findDependents(OutboxDependencyKey.likePattern(cmid)).isEmpty()

    private val OutboxEntity?.isInflight: Boolean get() = this?.state == OutboxState.INFLIGHT.name

    /** Les charges des lignes [kind] ancrées sur [targetId] encore dues au serveur (hors `EXHAUSTED`), la plus ancienne d'abord. */
    suspend fun unsentPayloads(kind: OutboxKind, targetId: String): List<String> =
        outboxDao.byKind(kind.name)
            .filter { it.targetId == targetId && it.state != OutboxState.EXHAUSTED.name }
            .map { it.payload }

    /** Les lignes `PENDING` d'un [kind], le plus ancien d'abord — ce que la reprise inspecte. */
    suspend fun pendingRows(kind: OutboxKind): List<OutboxEntity> =
        outboxDao.byState(OutboxState.PENDING.name).filter { it.kind == kind.name }

    /**
     * Retire les lignes terminales JETABLES dont la fenêtre ([OutboxTerminalRetention.windowFor]) est écoulée depuis leur
     * renoncement (`updatedAt`). Une ligne qui porte le texte de l'utilisateur n'a pas de fenêtre : elle reste.
     *
     * [terminalHold] retient une ligne dont l'effet n'est PAS encore défait localement, même fenêtre écoulée : la ligne est
     * encore la seule trace de ce qu'il reste à régler (une suppression refusée dont le règlement n'a pas fini, audit F1 de
     * #18909). Une rétention sans cette garde supposait « effet déjà défait » — faux tant que le règlement n'est pas marqué.
     *
     * @return combien de lignes sont sorties.
     */
    suspend fun purgeDiscardableTerminalRows(nowMs: Long = now()): Int {
        val doomed = outboxDao.exhaustedOlderThan(nowMs)
            .filter { row ->
                val window = row.kindEnum?.let(OutboxTerminalRetention::windowFor) ?: return@filter false
                row.updatedAt < nowMs - window && !terminalHold.holds(row, nowMs)
            }
            .map { it.cmid }
        if (doomed.isNotEmpty()) outboxDao.deleteAll(doomed)
        return doomed.size
    }

    /**
     * [retry] for a row that waits on prerequisites (a publication behind its uploads, #13417):
     * every EXHAUSTED prerequisite is revived first, otherwise the revived row would meet the
     * same dead dependency and be cascade-exhausted on the very next pass. A prerequisite that
     * is gone (delivered) or still queued is left as it is. They all come back TOGETHER, in one transaction.
     *
     * @return `false` when [cmid] no longer exists.
     */
    suspend fun retryWithPrerequisites(cmid: String): Boolean = database.withTransaction {
        val row = outboxDao.find(cmid) ?: return@withTransaction false
        OutboxDependencyKey.decode(row.dependsOn)
            .filter { outboxDao.find(it)?.stateEnum == OutboxState.EXHAUSTED }
            .forEach { retry(it) }
        retry(cmid)
    }

    /**
     * « Supprimer » une publication (iOS `OfflineQueue+PublicationCancel`) : dans UNE transaction, la ligne est retirée si
     * aucun drainer ne l'a réservée ([OutboxWithdrawal.Removed]), sinon elle porte la marque d'annulation
     * ([OutboxWithdrawal.Marked]) ; sans ligne, elle est déjà partie ([OutboxWithdrawal.Absent]). Les deux écritures sont
     * conditionnées dans leur requête : une réservation qui passe entre la lecture et l'écriture ne peut pas produire un
     * « retiré » sur une ligne en vol.
     */
    suspend fun withdrawUnlessInflight(cmid: String): OutboxWithdrawal {
        val withdrawal = database.withTransaction<OutboxWithdrawal> {
            val row = outboxDao.find(cmid) ?: return@withTransaction OutboxWithdrawal.Absent
            when {
                outboxDao.deleteUnlessInflight(cmid) == 1 -> OutboxWithdrawal.Removed(row)
                outboxDao.requestCancelIfInflight(cmid, now()) == 1 -> OutboxWithdrawal.Marked
                else -> OutboxWithdrawal.Absent
            }
        }
        if (withdrawal is OutboxWithdrawal.Removed) registry.end(cmid)
        return withdrawal
    }

    /** La marque d'annulation de [cmid], relue EN BASE — jamais sur la copie que le drainer a lue avant sa réservation. */
    suspend fun isCancelRequested(cmid: String): Boolean = outboxDao.find(cmid)?.cancelRequestedAt != null

    /**
     * L'auteur a supprimé la ligne pendant son vol et le sender l'a honoré ([SendResult.Cancelled]) : elle quitte la file
     * avec l'issue [OutboxOutcome.Cancelled] — jamais [OutboxOutcome.Succeeded], rien n'a été livré.
     */
    suspend fun markCancelledByAuthor(cmid: String) {
        outboxDao.deleteAll(listOf(cmid))
        emit(OutboxOutcome.Cancelled(cmid))
    }

    /** Les téléversements durables de la bulle [messageCid] (#16168), le plus ancien d'abord — ceux d'avant le champ n'y sont pas. */
    suspend fun uploadsOfMessage(messageCid: String): List<OutboxEntity> =
        outboxDao.byKind(OutboxKind.UPLOAD_MEDIA.name).filter { row ->
            row.payload.isNotBlank() &&
                runCatching { me.meeshy.sdk.net.MeeshyApi.json.decodeFromString<MediaUploadPayload>(row.payload) }.getOrNull()?.messageCid == messageCid
        }

    /** The queued row [cmid], or `null` once it is gone (delivered or discarded). */
    suspend fun row(cmid: String): OutboxEntity? = outboxDao.find(cmid)

    /**
     * Removes a row outright — a user **discarding** a permanently-failed mutation
     * (e.g. an exhausted story publish they no longer want to retry). Unknown
     * `cmid`s are a no-op. Unlike [markSucceeded] this signals no outcome: it is a
     * deliberate user removal, not a delivery. An upload leaving at that moment stops ([uploading]).
     */
    suspend fun discard(cmid: String) {
        outboxDao.deleteAll(listOf(cmid))
        live.cut(cmid)
        registry.end(cmid)
    }

    /** The still-queued rows that wait on [prerequisiteCmid] (an upload's message, #12956). */
    suspend fun dependentsOf(prerequisiteCmid: String): List<OutboxEntity> =
        outboxDao.findDependents(OutboxDependencyKey.likePattern(prerequisiteCmid))
            .filter { it.stateEnum != OutboxState.EXHAUSTED }

    /**
     * Grafts a delivered prerequisite's outcome into its still-queued dependents
     * (ARCHITECTURE.md §5) — the second half of the durable upload→publish chain.
     * For every row whose `dependsOn` is [prerequisiteCmid] and that is not `INFLIGHT`,
     * [rewrite] is applied to its payload; a non-`null` result is persisted, a `null`
     * result (no-op) leaves the row untouched. Only an in-flight dependent is skipped —
     * its request is already on the wire. An `EXHAUSTED` one is rewritten too (#13417):
     * a publication that gave up before its upload landed keeps the real id for its retry. The generic `(payload) -> payload?` shape keeps the queue agnostic
     * of any one mutation's payload format.
     *
     * @return how many dependents were actually rewritten.
     */
    suspend fun rewriteDependents(prerequisiteCmid: String, rewrite: (String) -> String?): Int =
        rewriteDependentRows(prerequisiteCmid) { rewrite(it.payload) }

    /** [rewriteDependents], handing [rewrite] the whole dependent row (its kind picks the write-back). */
    suspend fun rewriteDependentRows(prerequisiteCmid: String, rewrite: (OutboxEntity) -> String?): Int {
        val dependents = outboxDao.findDependents(OutboxDependencyKey.likePattern(prerequisiteCmid))
            .filter { it.stateEnum != OutboxState.INFLIGHT }
        var changed = 0
        for (row in dependents) {
            val newPayload = rewrite(row) ?: continue
            outboxDao.updatePayload(row.cmid, newPayload, now())
            changed++
        }
        return changed
    }

    /**
     * Crash-safe recovery (ARCHITECTURE.md §5) — any orphaned `INFLIGHT` row becomes `PENDING`; a row a live pass of this
     * process is still sending ([sendingLive]) is not orphaned (#14697).
     */
    suspend fun recoverInflight(): Int = outboxDao.resetInflightExcept(live.cmids, now())

    /**
     * The account a write beginning NOW belongs to (#13555) — taken by a caller when the user ACTS, before any work that
     * suspends, and handed back to [enqueue]; `null` when this repository is not fenced.
     */
    fun ticket(): AccountTicket? = fence?.ticket()

    /** The ticket of the work running here — the one installed at the gesture ([me.meeshy.sdk.session.withAccountTicket]) when there is one (#13558). */
    suspend fun currentTicket(): AccountTicket? = fence?.currentTicket()

    private sealed interface Written {
        data class Applied(val decision: CoalesceDecision) : Written
        data class Refused(val rowCount: Int) : Written
    }

    private suspend fun write(incoming: OutboxEntity): Written = database.withTransaction {
        val pending = outboxDao.deliverableForLane(incoming.lane)
            .filter { it.stateEnum == OutboxState.PENDING }
        val decision = OutboxCoalescer.decide(incoming, pending)
        val rowCount = if (decision is CoalesceDecision.Enqueue) outboxDao.count() else 0
        if (decision is CoalesceDecision.Enqueue && !OutboxCapacity.admits(rowCount)) {
            Written.Refused(rowCount)
        } else {
            apply(decision)
            Written.Applied(decision)
        }
    }

    private suspend fun apply(decision: CoalesceDecision) {
        when (decision) {
            is CoalesceDecision.Enqueue -> outboxDao.upsert(decision.row)
            is CoalesceDecision.Replace -> {
                outboxDao.deleteAll(decision.supersededCmids)
                outboxDao.upsert(decision.row)
            }
            is CoalesceDecision.Annihilate -> outboxDao.deleteAll(decision.cancelledCmids)
        }
    }

    private fun emit(outcome: OutboxOutcome) {
        registry.publish(outcome)
        _outcomes.tryEmit(outcome)
    }

    private fun now(): Long = System.currentTimeMillis()

    companion object {
        const val MAX_ATTEMPTS: Int = 5
        const val STALE_INFLIGHT_MS: Long = 30 * 60 * 1000L
        const val TOP_OF_QUEUE_LIMIT: Int = 50
        const val EXHAUSTED_RETENTION_MS: Long = 7 * 24 * 60 * 60 * 1000L
    }
}
