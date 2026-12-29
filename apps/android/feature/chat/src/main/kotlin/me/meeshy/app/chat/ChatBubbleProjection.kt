package me.meeshy.app.chat

import me.meeshy.sdk.cache.CacheResult
import me.meeshy.sdk.chat.LocallyHiddenMessages
import me.meeshy.sdk.conversation.LocalMessage
import me.meeshy.sdk.lang.LanguageResolver
import me.meeshy.sdk.model.MeeshyUser
import me.meeshy.sdk.model.MessageReactionRows
import me.meeshy.sdk.model.isoToEpochMillisOrNull
import me.meeshy.ui.component.bubble.BubbleContent

/**
 * The message-window projection of the conversation screen: how the cached
 * [LocalMessage] stream, the viewer's per-message toggles and the privacy/network
 * posture fold into [ChatUiState.messages]. Pure functions over the inputs — the
 * ViewModel only wires the flows that feed them, so the projection reads (and is
 * testable) without a ViewModel.
 */

/** Une fenêtre servie et ses bulles déjà projetées, hors du fil principal (#21928). */
internal class ProjectedWindow(
    val result: CacheResult<List<LocalMessage>>,
    val ownReactions: Map<String, Set<String>>,
    val bubbles: List<BubbleContent>?,
    val showReadReceipts: Boolean,
    val isOffline: Boolean,
)

internal data class BubbleInputs(
    val result: CacheResult<List<LocalMessage>>,
    val user: MeeshyUser?,
    val ownReactions: Map<String, Set<String>>,
    val reading: ChatReading,
    val recipientCount: Int,
)

internal fun <T> CacheResult<List<T>>.windowOrNull(): List<T>? = when (this) {
    is CacheResult.Fresh -> value
    is CacheResult.Stale -> value
    is CacheResult.Syncing -> value
    CacheResult.Empty -> emptyList()
    is CacheResult.Failed -> value
}

internal fun ChatUiState.applyResult(
    result: CacheResult<List<LocalMessage>>,
    currentUser: MeeshyUser?,
    ownReactions: Map<String, Set<String>>,
    mediaBaseUrl: String,
    recipientCount: Int,
    hidden: LocallyHiddenMessages,
    starredIds: Set<String>,
    reading: ChatReading,
    showReadReceipts: Boolean,
    isOffline: Boolean,
    bubbleMemo: BubbleMemoCache,
): ChatUiState = applyProjection(
    result,
    result.projectBubbles(
        currentUser, ownReactions, mediaBaseUrl, recipientCount, hidden, starredIds,
        reading, showReadReceipts, isOffline, bubbleMemo,
    ),
    ownReactions,
)

/**
 * Les bulles d'une fenêtre servie : le travail LOURD de la projection (Prisme, pied, groupes), qui ne lit aucun état de
 * l'écran — il se fait donc hors du fil principal (#21928, mesuré sur le S8 : une seconde par ouverture). `null` : une
 * fenêtre encore inconnue ([CacheResult.Syncing] sans valeur), l'écran garde ce qu'il montre.
 */
internal fun CacheResult<List<LocalMessage>>.projectBubbles(
    currentUser: MeeshyUser?,
    ownReactions: Map<String, Set<String>>,
    mediaBaseUrl: String,
    recipientCount: Int,
    hidden: LocallyHiddenMessages,
    starredIds: Set<String>,
    reading: ChatReading,
    showReadReceipts: Boolean,
    isOffline: Boolean,
    bubbleMemo: BubbleMemoCache,
): List<BubbleContent>? = windowOrNull()?.toBubbles(
    currentUser, ownReactions, mediaBaseUrl, recipientCount, hidden, starredIds,
    reading, showReadReceipts, isOffline, bubbleMemo,
)

/** Pose sur l'écran des bulles déjà projetées ([projectBubbles]) : léger, sur le fil principal. */
internal fun ChatUiState.applyProjection(
    result: CacheResult<List<LocalMessage>>,
    bubbles: List<BubbleContent>?,
    ownReactions: Map<String, Set<String>>,
): ChatUiState {
    val updated = when (result) {
        is CacheResult.Fresh -> copy(
            messages = bubbles.orEmpty(),
            ownReactions = ownReactions,
            isSyncing = false,
            showSkeleton = false,
            errorMessage = null,
        )
        is CacheResult.Stale -> copy(
            messages = bubbles.orEmpty(),
            ownReactions = ownReactions,
            isSyncing = true,
            showSkeleton = false,
        )
        is CacheResult.Syncing -> copy(
            messages = bubbles ?: messages,
            ownReactions = ownReactions,
            isSyncing = true,
            showSkeleton = result.value == null && messages.isEmpty() && errorMessage == null,
        )
        CacheResult.Empty -> copy(
            messages = emptyList(),
            ownReactions = ownReactions,
            isSyncing = false,
            showSkeleton = errorMessage == null,
        )
        is CacheResult.Failed -> copy(
            messages = bubbles ?: messages,
            ownReactions = ownReactions,
            isSyncing = false,
            showSkeleton = false,
        )
    }
    // Standing invariant, not just an open()-time guard (see openPinnedSheet's doc
    // comment "no empty sheet"): if the last pin drains away — peer/self unpin, or
    // the pinned message gets deleted — while the sheet is already open, close it
    // here too. Resetting isPinnedSheetOpen itself (not just hiding the rendering)
    // matters: a later new pin must require an explicit re-open, not silently
    // resurrect a sheet the user already dismissed by running out of content.
    val pinReconciled = if (updated.isPinnedSheetOpen && updated.pinnedMessages.isEmpty()) {
        updated.copy(isPinnedSheetOpen = false)
    } else {
        updated
    }
    // Same standing invariant for the reply-thread overlay: if the focused thread drains
    // to no live reply (every reply deleted) or its parent pages out while the overlay is
    // open, close it — no dead-end empty overlay, and a later new reply requires an
    // explicit re-open rather than silently resurrecting a dismissed overlay.
    return if (pinReconciled.replyThreadParentId != null && pinReconciled.replyThreadOverlay == null) {
        pinReconciled.copy(replyThreadParentId = null)
    } else {
        pinReconciled
    }
}

private fun List<LocalMessage>.toBubbles(
    currentUser: MeeshyUser?,
    ownReactions: Map<String, Set<String>>,
    mediaBaseUrl: String,
    recipientCount: Int,
    hidden: LocallyHiddenMessages,
    starredIds: Set<String>,
    reading: ChatReading,
    showReadReceipts: Boolean,
    isOffline: Boolean,
    bubbleMemo: BubbleMemoCache,
): List<BubbleContent> {
    val visible = MessageOrdering.order(filterNot { hidden.isHidden(it.message.id) }) { local ->
        MessageOrderInput(createdAtMillis = isoToEpochMillisOrNull(local.message.createdAt))
    }
    val rowInputs = ChatRowInputs.of(
        visible.map { local ->
            ChatRowCandidate(
                id = local.message.id,
                senderId = local.message.senderId,
                isOutgoing = currentUser?.id != null && local.message.senderId == currentUser.id,
                createdAtMillis = isoToEpochMillisOrNull(local.message.createdAt),
                isSystem = local.message.isSystemMessage,
                isDeleted = local.message.deletedAt != null,
            )
        },
    )
    // #5189 — drop cache entries for messages no longer in the visible window
    // (hidden, or paged out) before they'd otherwise sit unused forever.
    bubbleMemo.retain(visible.mapTo(mutableSetOf()) { it.message.id })
    // #24663 / #24664 — l'en-tête, l'identité et le geste de traduction d'une suite se posent sur le membre qui peut les porter.
    return ChatGroupBearers.elect(visible.map { local ->
        val inputs = rowInputs[local.message.id] ?: ChatRowInputs.Standalone
        bubbleMemo.build(
            local = reading.read(local),
            currentUser = currentUser,
            // iOS : l'identité de l'auteur ferme la suite (pied de la DERNIÈRE bulle).
            showSenderName = inputs.isLastInGroup,
            ownReactions = ownReactions[local.message.id] ?: MessageReactionRows.mine(local.message, currentUser?.id),
            recipientCount = recipientCount,
            activeLanguageCode = reading.choices[local.message.id],
            translationOffer = reading.offerFor(local.message),
            mediaBaseUrl = mediaBaseUrl,
            showReadReceipts = showReadReceipts,
            isOffline = isOffline,
        ).copy(
            isStarred = local.message.id in starredIds,
            isFirstInGroup = inputs.isFirstInGroup,
            isLastInGroup = inputs.isLastInGroup,
            isLastReceivedMessage = inputs.isLastReceived,
        )
    })
}

/**
 * Project the visible bubbles into the opaque searchable model. Deleted bubbles
 * (placeholder text) and bubbles with no textual body (image/file only) carry no
 * searchable text and are skipped; the stored original is searched alongside the
 * displayed translation so search stays translation-match aware.
 */
internal fun List<BubbleContent>.toSearchable(): List<SearchableMessage> =
    mapNotNull { bubble ->
        if (bubble.isDeleted) return@mapNotNull null
        val texts = listOfNotNull(bubble.text, bubble.originalText).filter { it.isNotBlank() }
        if (texts.isEmpty()) null else SearchableMessage(bubble.messageId, texts)
    }

internal object EmptyContentPreferences : LanguageResolver.ContentLanguagePreferences {
    override val systemLanguage: String? = null
    override val regionalLanguage: String? = null
    override val customDestinationLanguage: String? = null
}
