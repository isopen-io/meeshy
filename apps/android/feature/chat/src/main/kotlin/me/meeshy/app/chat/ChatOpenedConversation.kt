package me.meeshy.app.chat

import me.meeshy.sdk.composer.SlowModePolicy
import me.meeshy.sdk.lang.ComposeLanguageDefault
import me.meeshy.sdk.model.ApiConversation
import me.meeshy.sdk.model.MeeshyUser
import me.meeshy.sdk.model.call.HeaderCallEntry
import me.meeshy.sdk.model.conversationlist.ConversationRowMenuCapabilities
import me.meeshy.sdk.theme.accentHex
import me.meeshy.sdk.theme.displayTitle
import me.meeshy.sdk.theme.otherParticipantUserId

/**
 * Ce que la conversation ouverte apporte à l'écran, lu d'UNE ligne décodée : l'en-tête et le compositeur
 * ([applyTo]), et les faits voisins que le ViewModel tient à part (avatars des auteurs, destinataires d'un
 * accusé, entrée d'appel, invitation). Une seule projection, qu'elle vienne de la mémoire d'ouverture (#21923)
 * ou de la ligne Room : la première image et la suivante ne peuvent pas diverger.
 */
internal class ChatOpenedConversation(private val conversation: ApiConversation, private val viewer: MeeshyUser?) {

    private val viewerId = viewer?.id

    private val viewerRole: String? = conversation.participants.firstOrNull { it.userId == viewerId }?.role

    private val directPeerUserId: String? = conversation.otherParticipantUserId(viewerId)

    val avatarByUserId: Map<String, String?> = conversation.participants.associate { (it.userId ?: it.id) to it.avatar }

    val recipientCount: Int = conversation.participants.mapNotNull { it.userId }.filterNot { it == viewerId }.distinct().size

    val callEntry: HeaderCallEntry? = HeaderCallEntry.resolve(
        conversationId = conversation.id,
        conversationType = conversation.type,
        viewerConversationRole = viewerRole,
        viewerPlatformRole = viewer?.role,
        viewerIsGuest = viewer?.isAnonymous == true,
        directPeerUserId = directPeerUserId,
    )

    val mayInviteFriends: Boolean = ConversationRowMenuCapabilities.make(
        conversation.copy(currentUserRole = conversation.currentUserRole ?: viewerRole),
        viewer,
    ).invite

    /** Plain conversation: no end-to-end overlay stands between the cached rows and the bubbles. */
    val isPlain: Boolean = conversation.encryptionMode == null

    fun applyTo(state: ChatUiState): ChatUiState = state.copy(
        conversationTitle = conversation.displayTitle(currentUserId = viewerId),
        memberCount = conversation.memberCount,
        isGroup = conversation.type.lowercase() != "direct",
        accentColorHex = conversation.accentHex(),
        mentionDisplayNames = MentionRoster.displayNames(MentionRoster.fromParticipants(conversation.participants, excludeUserId = viewerId)),
        slowModeSeconds = conversation.slowModeSeconds,
        slowModeExempt = SlowModePolicy.isExemptRole(viewerRole),
        encryptionMode = conversation.encryptionMode,
        directPeerUserId = directPeerUserId,
        composerLanguageSeed = viewer?.let { user -> ComposeLanguageDefault.of(user, null) } ?: state.composerLanguageSeed,
    )
}
