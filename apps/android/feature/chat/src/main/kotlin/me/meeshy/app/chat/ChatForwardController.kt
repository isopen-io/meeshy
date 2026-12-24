package me.meeshy.app.chat

import androidx.work.WorkManager
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.emptyFlow
import kotlinx.coroutines.flow.flatMapLatest
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.launch
import me.meeshy.sdk.cache.CacheResult
import me.meeshy.sdk.conversation.LocalMessage
import me.meeshy.sdk.conversation.LocalSendState
import me.meeshy.sdk.conversation.MessageRepository
import me.meeshy.sdk.lang.LanguageResolver
import me.meeshy.sdk.model.ApiConversation
import me.meeshy.sdk.model.ApiMessage
import me.meeshy.sdk.model.ForwardRefusalReason
import me.meeshy.sdk.model.MeeshyUser
import me.meeshy.sdk.model.MessageEffects
import me.meeshy.sdk.model.exitOffer
import me.meeshy.sdk.model.isCopyableFromDevice
import me.meeshy.sdk.model.piece.PieceSealing
import me.meeshy.sdk.model.share.OutgoingShare
import me.meeshy.sdk.model.share.ShareDelivery
import me.meeshy.sdk.model.share.ShareDestination
import me.meeshy.sdk.model.share.ShareFailure
import me.meeshy.sdk.model.share.ShareLimits
import me.meeshy.sdk.model.share.ShareOutgoingBuilder
import me.meeshy.sdk.model.share.ShareOutgoingResult
import me.meeshy.sdk.model.share.SharePlanner
import me.meeshy.sdk.model.share.ShareSubject
import me.meeshy.sdk.outbox.OutOfThreadAdmission
import me.meeshy.sdk.outbox.OutOfThreadSendGate
import me.meeshy.sdk.outbox.OutboxFlushWorker
import me.meeshy.sdk.session.SessionRepository
import me.meeshy.sdk.share.ShareDeviceSending

/**
 * The single share sheet of the conversation screen (#13469): its lifecycle ([ChatUiState.forward]),
 * its recipients painted cache-first from the conversations already loaded, and the optimistic,
 * durable re-send of the source messages into every ticked recipient.
 */
internal class ChatForwardController(
    private val scope: CoroutineScope,
    private val state: ChatStateAccess,
    private val conversationId: String,
    private val messages: StateFlow<List<LocalMessage>>,
    private val messageRepository: MessageRepository,
    private val sessionRepository: SessionRepository,
    private val workManager: WorkManager,
    /** #13820 — every recipient is another conversation, known only by its cache: its mode is read again before anything is queued. */
    private val outOfThread: OutOfThreadSendGate,
    /** The blocklist: a direct conversation with a blocked person is never a recipient. */
    private val blockedUserIds: () -> Set<String> = { emptySet() },
    /** #26305 — what the gateway cannot copy, and every copy into an end-to-end conversation, leaves from this device. */
    private val fromDevice: ShareDeviceSending = ShareDeviceSending.None,
) {

    private var allConversations: List<ApiConversation> = emptyList()

    /**
     * Shares in flight, keyed by [shareKey] (source message → target). Durable across
     * close()/open() (unlike [ForwardUiState], recreated on open), so dismissing and reopening
     * the sheet mid-send can neither lose the guard nor let a second Send duplicate the copy.
     */
    private val inFlight = mutableSetOf<Pair<String, String>>()

    /**
     * How many messages of a share already left for a target ([shareKey]) when it failed part
     * way: a retry posts only the rest, never the copy that already reached the outbox twice.
     */
    private val alreadyPosted = mutableMapOf<Pair<String, String>, Int>()

    private fun shareKey(shareId: String, target: String) = shareId to target

    private companion object {
        /** Refusals the plan states in « Ce qui part » (and the builder never posts). */
        val WITHDRAWN_BY_THE_PLAN = setOf(ForwardRefusalReason.VIEW_ONCE, ForwardRefusalReason.AFTER_READ)
    }

    /**
     * #18932 — the conversation list feeds the picker only WHILE it is open: closed, nothing collects [conversations] —
     * no decoding of the whole list on every write, no revalidation of it on every stale emission. The picker searches
     * EVERY conversation the list holds ([ForwardTargets.of]), so the read is never bounded to the most recent ones; the
     * last list loaded stays for the next opening, repainted as soon as the stream answers.
     */
    @OptIn(ExperimentalCoroutinesApi::class)
    fun followConversationsWhileOpen(conversations: () -> Flow<CacheResult<List<ApiConversation>>>) {
        scope.launch {
            state.flow.map { it.forward != null }.distinctUntilChanged()
                .flatMapLatest { open -> if (open) conversations() else emptyFlow() }
                .collect { result -> onConversationsLoaded(result.windowOrNull()) }
        }
    }

    /**
     * The conversation list changed. A `null` window (nothing loaded yet) keeps the
     * previous list; an open picker repaints its targets either way.
     */
    fun onConversationsLoaded(conversations: List<ApiConversation>?) {
        allConversations = conversations ?: allConversations
        recomputeTargets()
    }

    /** Opens the share sheet for [messageId], dismissing the long-press action sheet. */
    fun open(messageId: String) = open(listOf(messageId))

    /**
     * Opens the sheet for a whole selection ([messageIds] in thread order, #13294). The first
     * message the exit law lets out is the sheet's source; when none does, the refusal card of the
     * first one is shown. A view-once or after-read message of the selection stays listed so the
     * plan withdraws it and « Ce qui part » says why (it never leaves); a sealed or deleted one is
     * dropped. A share of this source still in flight shows its rows as « sending ».
     */
    fun open(messageIds: List<String>) {
        val refusals = messageIds.associateWith { refusalFor(it) }
        val messageId = messageIds.firstOrNull { refusals[it] == null } ?: messageIds.first()
        val refusal = if (refusals.values.all { it != null }) refusals[messageId] else null
        val additional = messageIds.filter { id ->
            id != messageId && refusals[id].let { it == null || it in WITHDRAWN_BY_THE_PLAN }
        }
        val sending = inFlight.filter { it.first == messageId }.map { it.second }
        state.update {
            it.copy(
                actionMessageId = null,
                forward = ForwardUiState(
                    sourceMessageId = messageId,
                    additionalSourceMessageIds = additional,
                    refusal = refusal,
                    deliveries = sending.associateWith { ShareDelivery.Sending },
                ),
            )
        }
        updateForward { replan(it) }
        recomputeTargets()
    }

    /**
     * Opens the share sheet for ONE piece of [messageId] (#13596): the gateway copies only [attachmentId]
     * (`forwardedAttachmentIds`), without the text of its message. A sealed piece, a piece the message does
     * not carry, or a message the exit law keeps, shows the refusal card instead of recipients.
     */
    fun openPiece(messageId: String, attachmentId: String) {
        val refusal = pieceRefusalFor(messageId, attachmentId)
        val sending = inFlight.filter { it.first == "$messageId#$attachmentId" }.map { it.second }
        state.update {
            it.copy(
                actionMessageId = null,
                forward = ForwardUiState(
                    sourceMessageId = messageId,
                    pieceAttachmentId = attachmentId,
                    refusal = refusal,
                    deliveries = sending.associateWith { ShareDelivery.Sending },
                ),
            )
        }
        updateForward { replan(it) }
        recomputeTargets()
    }

    /**
     * The gateway refused the forward (`FORWARD_REFUSAL_CODES`): the same "does not leave
     * Meeshy" card as a local refusal, never a recipient list. An unknown code changes nothing.
     */
    fun onGatewayRefusal(code: String?) {
        val reason = ForwardRefusalReason.fromCode(code) ?: return
        state.update { s -> s.forward?.let { s.copy(forward = it.copy(refusal = reason)) } ?: s }
    }

    /**
     * What the exit law refuses for the message [messageId], or `null` when it may be forwarded.
     * Fail-closed on the conversation's regime: in an end-to-end conversation only what this device opened
     * itself leaves, as its own copy (#26305) — never a message served without its cipher flag.
     * A message deleted meanwhile is no longer available.
     */
    private fun refusalFor(messageId: String): ForwardRefusalReason? {
        val message = messages.value.firstOrNull { it.message.id == messageId }?.message ?: return null
        if (!message.deletedAt.isNullOrBlank()) return ForwardRefusalReason.SOURCE_UNAVAILABLE
        return ForwardRefusalReason.local(message.exitOffer(conversationIsEncrypted = state.value.isEndToEnd))
    }

    /** What keeps the piece [attachmentId] of [messageId] from leaving, or `null`. Fail-closed on sealing. */
    private fun pieceRefusalFor(messageId: String, attachmentId: String): ForwardRefusalReason? {
        val message = messages.value.firstOrNull { it.message.id == messageId }?.message
            ?: return ForwardRefusalReason.SOURCE_UNAVAILABLE
        refusalFor(messageId)?.let { return it }
        val piece = message.attachments.firstOrNull { it.id == attachmentId }
            ?: return ForwardRefusalReason.ATTACHMENT_NOT_IN_SOURCE
        return ForwardRefusalReason.ENCRYPTED_SOURCE.takeIf {
            !message.isCopyableFromDevice && PieceSealing.withholds(piece, message, conversationIsEncrypted = state.value.isEndToEnd)
        }
    }

    fun onQueryChange(query: String) {
        state.update { s -> s.forward?.let { s.copy(forward = it.copy(query = query)) } ?: s }
        recomputeTargets()
    }

    fun close() {
        state.update { it.copy(forward = null) }
    }

    // --- The single share sheet (#13469): tick recipients, then Send ---------------------------

    /** The synced source messages of the open sheet, in thread order. */
    private fun sources(forward: ForwardUiState): List<ApiMessage> {
        val synced = messages.value.filter { it.sendState == LocalSendState.SYNCED }.map { it.message }
        return (listOf(forward.sourceMessageId) + forward.additionalSourceMessageIds)
            .mapNotNull { id -> synced.firstOrNull { it.id == id && it.deletedAt.isNullOrBlank() } }
    }

    private fun subject(forward: ForwardUiState): ShareSubject {
        val encrypted = state.value.isEndToEnd
        val pieceId = forward.pieceAttachmentId
        val source = sources(forward)
        if (pieceId != null && source.isNotEmpty()) return ShareSubject.Piece(source.first(), pieceId, conversationId, encrypted)
        return ShareSubject.Messages(source, conversationId, conversationIsEncrypted = encrypted)
    }

    private fun replan(forward: ForwardUiState): ForwardUiState {
        val destinations = forward.selectedConversationIds.map { ShareDestination("conv:$it") }
        val plan = SharePlanner.plan(subject(forward).entry(), destinations)
        val bound = plan.flameMaxDurationSeconds
        val chosen = forward.chosenDurationSeconds?.let { if (bound != null) minOf(it, bound) else it }
        return forward.copy(plan = plan, chosenDurationSeconds = chosen ?: bound)
    }

    /** Ticks or unticks a recipient row; a row already served is inert, a failed one can be retried. */
    fun toggleRecipient(targetConversationId: String) = updateForward { forward ->
        val delivery = forward.deliveries[targetConversationId]
        if (delivery != null && delivery !is ShareDelivery.Failed) return@updateForward forward
        val selected = forward.selectedConversationIds
        replan(
            forward.copy(
                selectedConversationIds = if (targetConversationId in selected) selected - targetConversationId else selected + targetConversationId,
            ),
        )
    }

    fun onCaptionChange(text: String) = updateForward { it.copy(caption = text.take(ShareLimits.MAX_CAPTION_LENGTH)) }

    fun onDurationChange(seconds: Int) = updateForward { forward ->
        val bound = forward.plan?.flameMaxDurationSeconds
        forward.copy(chosenDurationSeconds = if (bound != null) minOf(seconds, bound) else seconds)
    }

    /**
     * Sends to every ticked recipient not yet served. Each row flips to « sending » at once (the
     * optimistic feedback); every copy is a local bubble in its target plus a durable outbox entry,
     * so the share survives going offline and closing the sheet. A failure flips only its own row,
     * and its retry posts only what had not left yet. The exit law is read again at the tap: a
     * source deleted or sealed meanwhile shows the refusal card and nothing leaves.
     */
    fun sendSelection() {
        val forward = state.value.forward ?: return
        if (forward.refusal != null || forward.plan?.canSend != true) return
        val sourceId = forward.shareId
        val reopened = forward.pieceAttachmentId
            ?.let { pieceRefusalFor(forward.sourceMessageId, it) }
            ?: refusalFor(forward.sourceMessageId)
        reopened?.let { reason ->
            updateForward { it.copy(refusal = reason, targets = emptyList()) }
            return
        }
        val user = sessionRepository.currentUser.value ?: return
        val pending = forward.selectedConversationIds.filter { id ->
            shareKey(sourceId, id) !in inFlight && forward.deliveries[id].let { it == null || it is ShareDelivery.Failed }
        }
        if (pending.isEmpty()) return
        val built = ShareOutgoingBuilder.build(subject(forward), emptySet(), forward.caption, forward.chosenDurationSeconds)
        if (built is ShareOutgoingResult.Refused) {
            pending.forEach { markDelivery(sourceId, it, ShareDelivery.Failed(built.failure)) }
            return
        }
        val outgoing = (built as ShareOutgoingResult.Ready).messages
        pending.forEach { target ->
            inFlight += shareKey(sourceId, target)
            markDelivery(sourceId, target, ShareDelivery.Sending)
        }
        // Leaving the screen right after Send never cuts a copy short: sealing and uploading a piece outlive it.
        scope.launch(NonCancellable) {
            val admissions = admissionsOf(pending)
            pending.forEach { target ->
                val delivery = deliver(outgoing, shareKey(sourceId, target), target, user, admissions[target])
                inFlight -= shareKey(sourceId, target)
                markDelivery(sourceId, target, delivery)
            }
            workManager.enqueue(OutboxFlushWorker.buildRequest())
        }
    }

    /** #13820 — the modes of every recipient are read together, within the bound of a single gesture. */
    private suspend fun admissionsOf(targets: List<String>): Map<String, OutOfThreadAdmission> = try {
        outOfThread.admitAll(targets)
    } catch (e: CancellationException) {
        throw e
    } catch (e: Exception) {
        emptyMap()
    }

    private suspend fun deliver(
        outgoing: List<OutgoingShare>,
        key: Pair<String, String>,
        target: String,
        user: MeeshyUser,
        admission: OutOfThreadAdmission?,
    ): ShareDelivery = try {
        when (admission) {
            null -> ShareDelivery.Failed(ShareFailure.GENERIC)
            OutOfThreadAdmission.END_TO_END ->
                post(outgoing, key, target, user, sealed = true)?.let { ShareDelivery.Failed(it) } ?: ShareDelivery.Sent
            OutOfThreadAdmission.UNREACHABLE -> ShareDelivery.Failed(ShareFailure.UNREACHABLE)
            OutOfThreadAdmission.SEND, OutOfThreadAdmission.QUEUE_UNTIL_MODE_KNOWN -> {
                val failure = post(outgoing, key, target, user, sealed = false)
                when {
                    failure != null -> ShareDelivery.Failed(failure)
                    admission == OutOfThreadAdmission.QUEUE_UNTIL_MODE_KNOWN -> ShareDelivery.Queued
                    else -> ShareDelivery.Sent
                }
            }
        }
    } catch (e: CancellationException) {
        throw e
    } catch (e: Exception) {
        ShareDelivery.Failed(ShareFailure.GENERIC)
    }

    /** The messages leave in order; the first refusal stops this recipient, and is what its row says. */
    private suspend fun post(
        outgoing: List<OutgoingShare>,
        key: Pair<String, String>,
        target: String,
        user: MeeshyUser,
        sealed: Boolean,
    ): ShareFailure? {
        outgoing.drop(alreadyPosted[key] ?: 0).forEach { post ->
            when {
                sealed -> fromDevice.seal(post, target, user)
                post.leavesFromDevice -> fromDevice.copy(post, target, user)
                else -> repost(post, target, user)
            }?.let { return it }
            alreadyPosted[key] = (alreadyPosted[key] ?: 0) + 1
        }
        alreadyPosted -= key
        return null
    }

    private suspend fun repost(post: OutgoingShare, target: String, user: MeeshyUser): ShareFailure? {
        messageRepository.sendOptimistic(
            conversationId = target,
            content = post.content,
            originalLanguage = post.originalLanguage ?: user.systemLanguage?.takeIf { it.isNotBlank() } ?: LanguageResolver.FALLBACK_LANGUAGE,
            sender = user,
            forwardedFromId = post.forwardedFromId,
            forwardedFromConversationId = post.forwardedFromConversationId,
            forwardedAttachmentIds = post.forwardedAttachmentIds,
            effects = MessageEffects(flags = post.effectFlags, ephemeralDuration = post.ephemeralDuration),
        )
        return null
    }

    private fun markDelivery(sourceId: String, target: String, delivery: ShareDelivery) = updateForward { forward ->
        if (forward.shareId != sourceId) return@updateForward forward
        forward.copy(deliveries = forward.deliveries + (target to delivery))
    }

    private fun updateForward(transform: (ForwardUiState) -> ForwardUiState) {
        state.update { s -> s.forward?.let { s.copy(forward = transform(it)) } ?: s }
    }

    private fun recomputeTargets() {
        state.update { s ->
            val forward = s.forward ?: return@update s
            if (forward.refusal != null) return@update s.copy(forward = forward.copy(targets = emptyList()))
            s.copy(
                forward = forward.copy(
                    targets = ForwardTargets.of(
                        conversations = allConversations,
                        sourceConversationId = conversationId,
                        query = forward.query,
                        currentUserId = sessionRepository.currentUser.value?.id,
                        blockedUserIds = blockedUserIds(),
                    ),
                ),
            )
        }
    }
}
