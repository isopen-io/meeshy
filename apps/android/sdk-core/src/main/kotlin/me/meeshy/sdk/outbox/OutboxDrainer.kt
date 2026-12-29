package me.meeshy.sdk.outbox

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.withContext
import me.meeshy.core.database.entity.OutboxEntity
import me.meeshy.sdk.media.KernelPieceRetry
import me.meeshy.sdk.media.MediaLocationRefusal
import me.meeshy.sdk.media.MediaLoss
import me.meeshy.sdk.media.MediaOnlineOnly
import me.meeshy.sdk.media.MediaRefusal
import me.meeshy.sdk.net.withMutationId
import me.meeshy.sdk.session.AccountFence
import me.meeshy.sdk.session.AccountTicket
import me.meeshy.sdk.session.withAccountTicket

/** Result of delivering one outbox mutation over the network. */
public sealed interface SendResult {

    /** Delivered and acknowledged (a 404 on a delete counts as success). */
    public data object Success : SendResult

    /**
     * Delivered, and the gateway returned a server id (an upload's real `mediaId`)
     * that must be grafted into every still-queued dependent before its gate opens.
     * Accounted as a delivery exactly like [Success].
     */
    public data class SuccessWithId(val producedId: String) : SendResult

    /** A retryable failure the server answered — 408, 429, 503, 5xx, 409. Costs an attempt of the budget, then backs off. */
    public data object TransientFailure : SendResult

    /**
     * The transport itself failed (connection, DNS, timeout, roaming): the server never judged the request. Costs NO attempt —
     * a network outage of a few minutes must not exhaust any row — and the row backs off on its own.
     */
    public data object TransportFailure : SendResult

    /**
     * A non-retryable failure — 4xx (other than 404), validation.
     *
     * @property unreadable the row's own payload cannot be decoded: it can never succeed, so the
     *   drainer deletes it once the outcome is published instead of keeping a dead row.
     */
    public data class PermanentFailure(val reason: String, val unreadable: Boolean = false) : SendResult

    /**
     * Not ready yet and not at fault — e.g. the origin of a transfer is not delivered. Costs no
     * attempt: the row waits (bounded by [OutboxDrainer.DEFERRED_MAX_WAIT_MS]) and is exhausted
     * cleanly beyond it.
     */
    public data class Deferred(val reason: String) : SendResult

    /**
     * L'auteur a supprimé la ligne pendant son vol, et le sender l'a vu avant d'envoyer (audit #15726 ; iOS
     * `OutboxCancellationError.cancelledByAuthor`) : la ligne part sans livraison, issue [OutboxOutcome.Cancelled].
     */
    public data object Cancelled : SendResult
}

/** Delivers a single [OutboxEntity] over the network; transient vs permanent is in the [SendResult]. */
public fun interface MutationSender {
    public suspend fun send(row: OutboxEntity): SendResult
}

/**
 * Summary of one [OutboxDrainer.drainLane] pass.
 *
 * @property heldBack an independent lane ([OutboxLanes.isIndependent]) drained PAST rows that must come back later — an
 *   upload waiting for its conversation's mode, or not yet due again (#13820): the lane did not stop, but a retry is owed.
 * @property superseded a request failed after its row had been put back in the queue (#26580): that failure was not written, and
 *   the row, which no pass could take while the request ran, is owed a pass at once.
 */
public data class DrainReport(
    val delivered: Int,
    val exhausted: Int,
    val stoppedOnTransientFailure: Boolean,
    val stoppedOnBlockedDependency: Boolean = false,
    val heldBack: Boolean = false,
    val superseded: Boolean = false,
)

/**
 * Drains one outbox lane in strict FIFO (ARCHITECTURE.md §5; ADR-006).
 *
 * A transient failure stops the lane immediately so message ordering holds —
 * a later message is never delivered ahead of an earlier, still-failing one.
 * A permanent failure (or a kind with no registered sender) exhausts that row
 * and the drain continues; an unreadable payload is deleted after its outcome is published.
 *
 * A row with a `dependsOn` prerequisite is gated on that prerequisite
 * ([OutboxDependencies]): a still-queued prerequisite **stops** the lane (the
 * dependent stays `PENDING` for the next pass) — except on a message lane, where the
 * waiting message is passed over and the messages composed after it leave (#14697,
 * [OutboxLanes.passesOverWaitingMedia]); either way the report owes a retry — while an `EXHAUSTED` prerequisite
 * cascade-exhausts the dependent — it can never run. This is the durable
 * upload→publish chain primitive: a media publish waits for its upload to land
 * and is abandoned with it if the upload gives up.
 *
 * When a prerequisite delivers a [SendResult.SuccessWithId], its real id is
 * grafted into every still-queued dependent's payload via [graftProducedId]
 * (placeholder = the prerequisite's own `cmid`) **before** the row is deleted, so
 * a publish queued offline with a placeholder media id delivers with the real one.
 * The graft receives the dependent ROW, so the write-back of the dependent's own kind
 * rewrites it — a post payload is never re-encoded as a story (#13417).
 *
 * [currentOwner], when set, enforces [OutboxAuthorGuard]: a row never leaves under another
 * account than its author — it is skipped (no attempt charged) until its author is signed in.
 * A [SendResult.Deferred] row costs no attempt either: it is rescheduled and holds its lane.
 *
 * A row whose conversation's mode cannot be read ([OutboxAdmissionVerdict.WAIT], #13820) is rescheduled without an
 * attempt and exhausted once it has waited [DEFERRED_MAX_WAIT_MS] — its bubble and its bytes are kept for « Réessayer »,
 * and its dependents inherit [OutboxPlaintextAdmission.REASON_MODE_UNCONFIRMED]; once admitted, its wait starts over.
 * A message lane stops on it (FIFO). An INDEPENDENT lane ([OutboxLanes.isIndependent] — the media lane) holds no order
 * between its rows: the waiting upload waits ALONE, a row not yet due is passed over, and the lane drains on and reports
 * [DrainReport.heldBack] so a retry comes back for them.
 */
public class OutboxDrainer(
    private val outbox: OutboxRepository,
    private val senders: Map<OutboxKind, MutationSender>,
    private val onExhausted: suspend (OutboxEntity) -> Unit = {},
    private val graftProducedId: (dependent: OutboxEntity, placeholder: String, realId: String) -> String? =
        { _, _, _ -> null },
    private val currentOwner: (() -> String?)? = null,
    private val now: () -> Long = System::currentTimeMillis,
    /** #12956 — never lets a plaintext row leave for a conversation this device knows end-to-end. */
    private val plaintextAdmission: OutboxPlaintextAdmission = OutboxPlaintextAdmission.AdmitAll,
    /**
     * #13555 — when set, the account a row is judged and SENT under is the fence's: the send runs inside
     * [AccountFence.guard], so closing the account cancels it before the next account can sign in, and its outcome is
     * never written once that account has closed.
     */
    private val fence: AccountFence? = null,
) {
    public suspend fun drainLane(lane: String): DrainReport {
        var delivered = 0
        var exhausted = 0
        var heldBack = false
        var waitingMedia = false
        var superseded = false
        val independent = OutboxLanes.isIndependent(lane)
        val passesOverWaitingMedia = OutboxLanes.passesOverWaitingMedia(lane)
        val pending = outbox.deliverable(lane).filter { it.stateEnum == OutboxState.PENDING }

        for (row in pending) {
            val kind = row.kindEnum ?: continue
            val ticket = fence?.ticket()
            if (ticket != null || currentOwner != null) {
                when (OutboxAuthorGuard.verdict(row.ownerId, ticket?.ownerId ?: currentOwner?.invoke())) {
                    AuthorVerdict.SEND -> Unit
                    AuthorVerdict.WAIT -> continue
                    AuthorVerdict.EXHAUST_NO_AUTHOR -> {
                        outbox.markExhausted(row.cmid, OutboxAuthorGuard.REASON_NO_AUTHOR)
                        exhaust(ticket, settled(row, OutboxAuthorGuard.REASON_NO_AUTHOR))
                        exhausted++
                        continue
                    }
                }
            }
            if ((row.nextAttemptAt ?: 0L) > now()) {
                if (!independent) return blocked(delivered, exhausted)
                heldBack = true
                continue
            }
            val prerequisites = OutboxDependencyKey.decode(row.dependsOn)
            if (prerequisites.isNotEmpty()) {
                val states = prerequisites.map { outbox.stateOf(it) }
                when (OutboxDependencies.verdictAll(states)) {
                    DependencyVerdict.BLOCKED -> {
                        if (!passesOverWaitingMedia) return blocked(delivered, exhausted)
                        waitingMedia = true
                        continue
                    }
                    DependencyVerdict.FAILED -> {
                        val failed = prerequisites.filterIndexed { i, _ ->
                            states[i] == OutboxState.EXHAUSTED
                        }
                        val reason = cascadeReason(failed)
                        outbox.markExhausted(row.cmid, reason)
                        exhaust(ticket, settled(row, reason))
                        exhausted++
                        continue
                    }
                    DependencyVerdict.SATISFIED -> Unit
                }
            }
            val sender = senders[kind]
            if (sender == null) {
                val reason = "No sender registered for ${row.kind}"
                outbox.markExhausted(row.cmid, reason)
                exhaust(ticket, settled(row, reason))
                exhausted++
                continue
            }
            when (plaintextAdmission.judge(row)) {
                OutboxAdmissionVerdict.ADMIT ->
                    if (row.waitingSince != null && OutboxPlaintextAdmission.isModeUnconfirmed(row.lastError)) {
                        outbox.endWait(row.cmid, OutboxPlaintextAdmission.REASON_MODE_UNCONFIRMED)
                    }
                OutboxAdmissionVerdict.WITHHOLD -> {
                    outbox.markExhausted(row.cmid, OutboxPlaintextAdmission.REASON_END_TO_END)
                    exhaust(ticket, settled(row, OutboxPlaintextAdmission.REASON_END_TO_END))
                    exhausted++
                    continue
                }
                // #13628 — mode inconnu et illisible : la ligne reste PENDING (aucun essai compté) et reprend au retour du réseau.
                // #13820 — l'attente est BORNÉE (DEFERRED_MAX_WAIT_MS) puis la ligne échoue, sa bulle et ses octets gardés pour
                // « Réessayer » ; une lane de messages s'arrête (FIFO), la lane indépendante (média) passe aux lignes suivantes.
                OutboxAdmissionVerdict.WAIT -> {
                    // La lane de messages reste due (le retour du réseau la relance aussitôt) ; seule la pièce attend son tour.
                    val retryAfter = if (independent) DEFERRED_RETRY_MS else 0L
                    val waits = outbox.defer(row.cmid, OutboxPlaintextAdmission.REASON_MODE_UNCONFIRMED, retryAfter, DEFERRED_MAX_WAIT_MS)
                    if (!independent) outbox.waitBehind(lane, row.cmid, OutboxPlaintextAdmission.REASON_MODE_UNCONFIRMED)
                    if (!waits) {
                        exhaust(ticket, settled(row, null))
                        exhausted++
                        continue
                    }
                    if (!independent) return DrainReport(delivered, exhausted, stoppedOnTransientFailure = true)
                    heldBack = true
                    continue
                }
                // #13628 — la passerelle refuse de servir la conversation (403, 410, son 404 CONVERSATION_NOT_FOUND) : la ligne ne bloque pas sa file à jamais.
                OutboxAdmissionVerdict.UNREACHABLE -> {
                    outbox.markExhausted(row.cmid, OutboxPlaintextAdmission.REASON_CONVERSATION_UNREACHABLE)
                    exhaust(ticket, settled(row, OutboxPlaintextAdmission.REASON_CONVERSATION_UNREACHABLE))
                    exhausted++
                    continue
                }
            }
            when (val step = deliver(ticket, sender, kind, row)) {
                Step.Delivered -> delivered++
                Step.Cancelled -> Unit
                Step.Claimed -> if (!independent) return DrainReport(delivered, exhausted, stoppedOnTransientFailure = false)
                Step.Held -> return blocked(delivered, exhausted)
                Step.Retrying -> return DrainReport(delivered, exhausted, stoppedOnTransientFailure = true)
                Step.Superseded -> {
                    superseded = true
                    if (!independent) return DrainReport(delivered, exhausted, stoppedOnTransientFailure = false, superseded = true)
                }
                is Step.GaveUp -> {
                    exhausted++
                    if (step.stopsLane) return DrainReport(delivered, exhausted, stoppedOnTransientFailure = true)
                }
            }
        }
        return DrainReport(
            delivered,
            exhausted,
            stoppedOnTransientFailure = false,
            stoppedOnBlockedDependency = waitingMedia,
            heldBack = heldBack,
            superseded = superseded,
        )
    }

    /**
     * One row: reserved, sent, its outcome written while the pass still holds it, then settled when it gave up. A pass cut in
     * between — the worker replaced or stopped, the network lost — gives the row back before it lets it go (#26656).
     */
    private suspend fun deliver(ticket: AccountTicket?, sender: MutationSender, kind: OutboxKind, row: OutboxEntity): Step {
        val step = outbox.sendingLive(row.cmid) {
            try {
                when (val sent = sendUnder(ticket, sender, row)) {
                    Attempt.Closed -> Step.Held
                    Attempt.Claimed -> Step.Claimed
                    Attempt.Dropped -> Step.Cancelled
                    is Attempt.Sent -> record(kind, row, sent.result)
                }
            } catch (cut: CancellationException) {
                withContext(NonCancellable) { outbox.giveBack(row.cmid) }
                throw cut
            }
        } ?: Step.Claimed
        if (step is Step.GaveUp) exhaust(ticket, settled(row, step.reason))
        return step
    }

    /**
     * Writes what the request answered. A delivery always counts; a failure only on the row this pass reserved (#26580) — the
     * row a cut failed, a person tried again or removed while the request still ran is not touched.
     */
    private suspend fun record(kind: OutboxKind, row: OutboxEntity, result: SendResult): Step = when (result) {
        SendResult.Success -> {
            outbox.markSucceeded(row.cmid)
            Step.Delivered
        }
        is SendResult.SuccessWithId -> {
            outbox.rewriteDependentRows(row.cmid) { dependent -> graftProducedId(dependent, row.cmid, result.producedId) }
            outbox.markSucceeded(row.cmid)
            Step.Delivered
        }
        SendResult.Cancelled -> {
            outbox.markCancelledByAuthor(row.cmid)
            Step.Cancelled
        }
        SendResult.TransientFailure -> recordTransient(kind, row)
        SendResult.TransportFailure ->
            if (outbox.markTransportFailed(row.cmid, "Transport failure", OutboxBackoff.transportDelayMs())) Step.Retrying else Step.Superseded
        is SendResult.Deferred ->
            if (outbox.defer(row.cmid, result.reason, DEFERRED_RETRY_MS, DEFERRED_MAX_WAIT_MS, onlyIfHeld = true)) Step.Held else Step.GaveUp(null)
        is SendResult.PermanentFailure -> when {
            result.unreadable -> {
                outbox.discardUnreadable(row.cmid, result.reason)
                Step.GaveUp(result.reason)
            }
            outbox.markExhausted(row.cmid, result.reason, onlyIfHeld = true) -> Step.GaveUp(result.reason)
            else -> Step.Superseded
        }
    }

    private suspend fun recordTransient(kind: OutboxKind, row: OutboxEntity): Step {
        val attempts = (outbox.row(row.cmid)?.attempts ?: row.attempts) + 1
        return when (outbox.markFailed(row.cmid, TRANSIENT_REASON, OutboxBackoff.delayMs(kind, attempts), onlyIfHeld = true)) {
            null -> Step.Superseded
            OutboxState.EXHAUSTED -> Step.GaveUp(TRANSIENT_REASON, stopsLane = true)
            else -> Step.Retrying
        }
    }

    /** #19422 — le dénouement d'une ligne s'exécute sous le compte qui l'a jugée, jamais sous celui adopté entre-temps. */
    private suspend fun exhaust(ticket: AccountTicket?, row: OutboxEntity) {
        withAccountTicket(ticket) { onExhausted(row) }
    }

    /**
     * #13820 — la ligne telle que son échec l'a laissée, relue après [OutboxRepository.markExhausted] : `onExhausted` décide sur
     * sa raison d'ÉCHEC (garder ou jeter des octets), jamais sur celle d'une attente antérieure. Une ligne déjà retirée garde
     * [reason] si elle est connue.
     */
    private suspend fun settled(row: OutboxEntity, reason: String?): OutboxEntity =
        outbox.row(row.cmid) ?: row.copy(lastError = reason ?: row.lastError)

    /**
     * Ce que dit un dépendant dont un prérequis a échoué : un média refusé pour son lieu (#13550) se transmet tel quel — la
     * bulle, la publication non envoyée le disent, et ne proposent pas un nouvel essai voué au même refus ; un média perdu sur
     * l'appareil ([MediaLoss], #13554) ou refusé par le serveur ([MediaRefusal], #26580) de même ; une pièce du Kernel coupée en
     * route ([MediaOnlineOnly], #26549), ou dont les octets attendent un nouvel essai ([KernelPieceRetry], #26580), le dit aussi,
     * et se renvoie ; sinon, la liste.
     */
    private suspend fun cascadeReason(failed: List<String>): String {
        val reasons = failed.mapNotNull { outbox.row(it)?.lastError }
        return CASCADED.firstNotNullOfOrNull { isReason -> reasons.firstOrNull(isReason) }
            // L'attente trop longue enveloppe cette raison-là : le dépendant porte la raison nue, celle que sa bulle sait lire (#13820).
            ?: OutboxPlaintextAdmission.REASON_MODE_UNCONFIRMED.takeIf { reasons.any(OutboxPlaintextAdmission::isModeUnconfirmed) }
            ?: "Prerequisite(s) failed: ${failed.joinToString()}"
    }

    /**
     * The send, under [ticket]'s account when fenced. [Attempt.Closed] once that account closed (the send was cancelled, or
     * its outcome is moot); [Attempt.Claimed] when an overlapping pass already holds the row (#15677) — nothing left.
     */
    private suspend fun sendUnder(ticket: AccountTicket?, sender: MutationSender, row: OutboxEntity): Attempt {
        val send: suspend () -> Attempt = {
            outbox.reserve(row.cmid, now())?.let { reserved -> request(sender, reserved) } ?: Attempt.Claimed
        }
        val fence = fence
        if (fence == null || ticket == null) return send()
        return fence.guard(ticket, send)?.takeIf { fence.isCurrent(ticket) } ?: Attempt.Closed
    }

    /** The request of a reserved row. An upload's stops with its row ([OutboxRepository.uploading], #26580). */
    private suspend fun request(sender: MutationSender, row: OutboxEntity): Attempt {
        val send: suspend () -> SendResult = { withMutationId(row.cmid) { sender.send(row) } }
        val result = if (row.kindEnum == OutboxKind.UPLOAD_MEDIA) outbox.uploading(row.cmid, send) else send()
        return result?.let(Attempt::Sent) ?: Attempt.Dropped
    }

    private sealed interface Attempt {
        data class Sent(val result: SendResult) : Attempt
        data object Claimed : Attempt

        /** The person removed the upload while it was leaving: its request stopped, nothing is owed (#26580). */
        data object Dropped : Attempt
        data object Closed : Attempt
    }

    /** What one row's turn left the lane to do. */
    private sealed interface Step {
        data object Delivered : Step
        data object Cancelled : Step

        /** An overlapping pass holds the row (#15677). */
        data object Claimed : Step

        /** The lane waits: the account closed, or the row was put off. */
        data object Held : Step
        data object Retrying : Step

        /** The failure of a request whose row is no longer the one the pass reserved (#26580): nothing was written. */
        data object Superseded : Step

        data class GaveUp(val reason: String?, val stopsLane: Boolean = false) : Step
    }

    private fun blocked(delivered: Int, exhausted: Int) = DrainReport(
        delivered,
        exhausted,
        stoppedOnTransientFailure = false,
        stoppedOnBlockedDependency = true,
    )

    public companion object {
        private const val TRANSIENT_REASON: String = "Transient delivery failure"

        /** Les raisons qu'un dépendant reprend de son prérequis, la plus grave d'abord : ce qu'aucun essai ne répare passe devant. */
        private val CASCADED: List<(String?) -> Boolean> = listOf(
            MediaLocationRefusal::isReason,
            MediaLoss::isReason,
            MediaRefusal::isReason,
            MediaOnlineOnly::isReason,
            KernelPieceRetry::keepsBytes,
        )

        /** How long a deferred row waits before the drainer looks at it again. */
        public const val DEFERRED_RETRY_MS: Long = 15_000L

        /** Beyond this, a row that is still deferred gives up (an origin that never arrives). */
        public const val DEFERRED_MAX_WAIT_MS: Long = 30 * 60 * 1000L
    }
}
