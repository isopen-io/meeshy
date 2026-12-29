package me.meeshy.sdk.outbox.senders

import me.meeshy.sdk.e2ee.EndToEndRegimeLedger
import me.meeshy.sdk.net.ApiError
import me.meeshy.sdk.net.NetworkResult
import me.meeshy.sdk.outbox.SendFailureClassifier
import me.meeshy.sdk.outbox.SendResult
import me.meeshy.sdk.outbox.toSendResult
import me.meeshy.sdk.socket.MessageGesture
import me.meeshy.sdk.socket.MessageGestureOutcome
import me.meeshy.sdk.socket.MessageGestureSending

/**
 * Un geste de la file part par la socket quand elle est ouverte, par sa route REST sinon. Un refus au code décisif rend le
 * MÊME verdict que la route : le clair refusé apprend le régime de la conversation, une limite du jour abandonne la ligne, un
 * débit dépassé la garde pour plus tard.
 */
internal suspend fun MessageGestureSending.deliver(
    gesture: MessageGesture,
    conversationId: String?,
    ledger: EndToEndRegimeLedger,
    rest: suspend () -> SendResult,
): SendResult = when (val outcome = send(gesture)) {
    MessageGestureOutcome.Applied -> SendResult.Success
    MessageGestureOutcome.NotDelivered -> rest()
    MessageGestureOutcome.Unanswered -> rest().let { if (it.saysGoneAfter(gesture)) SendResult.Success else it }
    is MessageGestureOutcome.Refused -> {
        val refusal = NetworkResult.Failure(
            ApiError(
                message = outcome.refusal.message.orEmpty(),
                code = outcome.refusal.code,
                limit = outcome.refusal.limit,
                resetAtEpochMillis = outcome.refusal.resetAt,
            ),
        )
        PlaintextRefusal.of(refusal, conversationId, ledger) ?: refusal.toSendResult(conversationId, ledger)
    }
}

/** La suppression restée sans accusé s'est appliquée : la redire trouve le message déjà parti, ce qui est l'effet demandé. */
private fun SendResult.saysGoneAfter(gesture: MessageGesture): Boolean =
    gesture is MessageGesture.Delete && this is SendResult.PermanentFailure && SendFailureClassifier.refusedAsGone(reason)
