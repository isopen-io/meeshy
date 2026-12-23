package me.meeshy.app.navigation

import android.net.Uri
import android.os.Bundle
import androidx.navigation.NamedNavArgument
import androidx.navigation.NavType
import androidx.navigation.navArgument
import me.meeshy.app.calls.CallConfig
import me.meeshy.app.chat.ChatCallRequest
import me.meeshy.app.chat.ChatRejoinRequest
import me.meeshy.app.conversations.ConversationRowJoinRequest
import me.meeshy.sdk.model.call.CallRecord
import me.meeshy.sdk.model.call.group.GroupCallEvidence

/**
 * Single source of truth for the call navigation route: how a caller (chat header,
 * journal re-dial, or an incoming-call notification tap) encodes a call's context
 * into a route, and how that route's decoded arguments map back into the immutable
 * [CallConfig] the call screen drives.
 *
 * Threading the real [CallConfig.conversationId] is what makes an outgoing call
 * functional — `CallViewModel.start` → `emitInitiate(conversationId, …)` needs a
 * real room id. Threading the server [CallConfig.callId] is what makes an
 * **incoming** call answerable — `emitJoin`/`emitEnd` are keyed by it.
 *
 * The route is a **static `call` path + all-optional query args**: no free-text or
 * id value ever occupies a required path segment, so a blank conversation id or
 * peer name can never collapse the route or fail to match (Compose Navigation
 * requires non-empty path segments). Outgoing and incoming are the same route with
 * a different query string. Every navigation decision lives here (pure,
 * unit-tested) so the [MeeshyApp] `NavHost` glue stays a thin wiring layer.
 */
object CallRoute {
    const val CONVERSATION_ID_ARG: String = "conversationId"
    const val PEER_NAME_ARG: String = "peerName"
    const val VIDEO_ARG: String = "video"
    const val CALL_ID_ARG: String = "callId"
    const val INCOMING_ARG: String = "incoming"
    const val ANSWER_ARG: String = "answer"
    const val PEER_ID_ARG: String = "peerId"
    const val GROUP_ARG: String = "group"
    const val GROUP_TITLE_ARG: String = "groupTitle"

    /** Micro refusé, la conversation de l'appel s'ouvre au lieu de revenir en arrière (#12273). */
    const val CHAT_ON_DENIAL_ARG: String = "chatOnDenial"

    /** The `NavHost` route pattern: a static path with ten optional query placeholders. */
    const val PATTERN: String =
        "call?$CONVERSATION_ID_ARG={$CONVERSATION_ID_ARG}" +
            "&$PEER_NAME_ARG={$PEER_NAME_ARG}" +
            "&$VIDEO_ARG={$VIDEO_ARG}" +
            "&$CALL_ID_ARG={$CALL_ID_ARG}" +
            "&$INCOMING_ARG={$INCOMING_ARG}" +
            "&$ANSWER_ARG={$ANSWER_ARG}" +
            "&$PEER_ID_ARG={$PEER_ID_ARG}" +
            "&$GROUP_ARG={$GROUP_ARG}" +
            "&$GROUP_TITLE_ARG={$GROUP_TITLE_ARG}" +
            "&$CHAT_ON_DENIAL_ARG={$CHAT_ON_DENIAL_ARG}"

    /**
     * Les arguments de [PATTERN], déclarés une seule fois (#23907) : la destination d'appel et ses témoins de
     * navigation lisent cette liste, si bien qu'un type, une nullabilité ou un défaut ne peut diverger entre eux.
     */
    val navArguments: List<NamedNavArgument> = listOf(
        navArgument(CONVERSATION_ID_ARG) { type = NavType.StringType; nullable = true; defaultValue = null },
        navArgument(PEER_NAME_ARG) { type = NavType.StringType; nullable = true; defaultValue = null },
        navArgument(VIDEO_ARG) { type = NavType.BoolType; defaultValue = false },
        navArgument(CALL_ID_ARG) { type = NavType.StringType; nullable = true; defaultValue = null },
        navArgument(INCOMING_ARG) { type = NavType.BoolType; defaultValue = false },
        navArgument(ANSWER_ARG) { type = NavType.BoolType; defaultValue = false },
        navArgument(PEER_ID_ARG) { type = NavType.StringType; nullable = true; defaultValue = null },
        navArgument(GROUP_ARG) { type = NavType.BoolType; defaultValue = false },
        navArgument(GROUP_TITLE_ARG) { type = NavType.StringType; nullable = true; defaultValue = null },
        navArgument(CHAT_ON_DENIAL_ARG) { type = NavType.BoolType; defaultValue = false },
    )

    /** Une route qui mène à l'écran d'appel, quels que soient ses arguments. */
    fun isCallRoute(route: String?): Boolean = route == CALL_PATH || route?.startsWith("$CALL_PATH?") == true

    private const val CALL_PATH = "call"

    /**
     * Build the concrete route for an outgoing call placed from a chat. The
     * conversation id and the free-text peer name are percent-encoded so a value
     * containing `/`, `&` or `=` never breaks the query string.
     */
    fun path(conversationId: String, peerName: String, isVideo: Boolean, isGroupConversation: Boolean = false): String =
        "call?$CONVERSATION_ID_ARG=${Uri.encode(conversationId)}" +
            "&$PEER_NAME_ARG=${Uri.encode(peerName)}" +
            "&$VIDEO_ARG=$isVideo" +
            groupArgument(isGroupConversation)

    /**
     * La conversation de groupe (#23632) : dite seulement quand elle l'est, si bien qu'une route qui ne la connaît pas
     * reste exactement celle d'avant, et que l'écran d'appel la remet au maillage sans attendre sa sonde.
     */
    private fun groupArgument(isGroupConversation: Boolean): String =
        if (isGroupConversation) "&$GROUP_ARG=true" else ""

    /**
     * « Rappeler » depuis la notification d'un appel manqué (#12273) : un appel sortant ordinaire, qui part parfois d'une
     * application fermée et n'a donc rien derrière lui — micro refusé, il mène à la conversation.
     */
    fun callBack(conversationId: String, peerName: String, isVideo: Boolean, isGroupConversation: Boolean = false): String =
        "${path(conversationId, peerName, isVideo, isGroupConversation)}&$CHAT_ON_DENIAL_ARG=true"

    /** L'appel lancé depuis le fil (#23632) : sa route porte la conversation de groupe que le fil connaît. */
    fun forChat(conversationId: String, request: ChatCallRequest): String =
        path(conversationId, request.peerName, request.isVideo, request.isGroupConversation)

    /**
     * Build the concrete route for an **incoming** call surfaced by a full-screen
     * notification tap. Reuses [path] for the shared context, then appends the
     * server-minted [callId] (percent-encoded) and the incoming flag. Decoding this
     * through [config] yields a non-outgoing [CallConfig] that already carries the
     * real id, so the call screen answers the existing call rather than initiating
     * a new one.
     *
     * [callerId] is the ringing user (the `call:initiated` initiator, or the push `callerUserId`), the iOS
     * `remoteUserId` (#13875): it names the caller to Telecom and seeds the peer the screen negotiates with. A ring
     * that does not know it (an older push) omits the argument, so its route is exactly the one it always was.
     */
    fun incoming(
        callId: String,
        conversationId: String,
        callerName: String,
        isVideo: Boolean,
        autoAnswer: Boolean = false,
        callerId: String = "",
        isGroupConversation: Boolean = false,
        groupTitle: String? = null,
    ): String =
        "${path(conversationId, callerName, isVideo, isGroupConversation)}" +
            "&$CALL_ID_ARG=${Uri.encode(callId)}" +
            "&$INCOMING_ARG=true" +
            "&$ANSWER_ARG=$autoAnswer" +
            callerId.takeIf { it.isNotBlank() }?.let { "&$PEER_ID_ARG=${Uri.encode(it)}" }.orEmpty() +
            groupTitleArgument(isGroupConversation, groupTitle)

    /** Le nom du groupe (#23709) : dit seulement pour un groupe qui en a un, la route d'une sonnerie sans titre ne change pas. */
    private fun groupTitleArgument(isGroupConversation: Boolean, groupTitle: String?): String =
        groupTitle?.trim()?.takeIf { isGroupConversation && it.isNotEmpty() }?.let { "&$GROUP_TITLE_ARG=${Uri.encode(it)}" }.orEmpty()

    /**
     * Rejoindre depuis le fil un appel encore vivant (#23745) : la sonnerie entrante répondue d'office, si bien que le
     * chemin de jonction adopte l'identifiant serveur — jamais un nouvel appel sortant — et porte la conversation de
     * groupe que le fil connaît, comme un appel lancé du même fil ([forChat]).
     */
    fun rejoinFromChat(conversationId: String, request: ChatRejoinRequest): String =
        incoming(
            callId = request.callId,
            conversationId = conversationId,
            callerName = request.call.peerName,
            isVideo = request.call.isVideo,
            autoAnswer = true,
            isGroupConversation = request.call.isGroupConversation,
        )

    /**
     * Rejoindre depuis la LISTE un appel encore vivant (#23770) : la même sonnerie répondue d'office que depuis le fil
     * ([rejoinFromChat]), avec la conversation de groupe et le nom du groupe que la ligne connaît.
     */
    fun rejoinFromList(request: ConversationRowJoinRequest): String =
        incoming(
            callId = request.callId,
            conversationId = request.conversationId,
            callerName = request.callerName,
            isVideo = request.isVideo,
            autoAnswer = true,
            callerId = request.callerId,
            isGroupConversation = request.isGroupConversation,
            groupTitle = request.groupTitle,
        )

    /**
     * Map already-decoded navigation arguments into the [CallConfig] the call
     * screen drives. Null / absent args degrade to blank (or audio / outgoing) so
     * a malformed deep link yields an inert call that simply can't initiate —
     * never a crash. For an **outgoing** call [callId] stays blank (it mints its
     * own via the initiate ACK) and [incoming] is false; an **incoming** deep link
     * supplies both, adopting the server id and flipping the direction.
     */
    fun config(
        conversationId: String?,
        peerName: String?,
        isVideo: Boolean?,
        callId: String? = null,
        incoming: Boolean = false,
        peerId: String? = null,
        isGroupConversation: Boolean = false,
        groupTitle: String? = null,
    ): CallConfig =
        CallConfig(
            peerId = peerId.orEmpty(),
            peerName = peerName.orEmpty(),
            isVideo = isVideo ?: false,
            isOutgoing = !incoming,
            conversationId = conversationId.orEmpty(),
            callId = callId.orEmpty(),
            isGroupConversation = isGroupConversation,
            groupTitle = groupTitle?.trim()?.takeIf { isGroupConversation && it.isNotEmpty() },
        )

    /**
     * Les arguments de navigation de [PATTERN], déjà typés par la `NavHost`, en [CallConfig] : la lecture que
     * l'écran d'appel fait de sa route, en un seul lieu testé (#23632). La `NavHost` a DÉJÀ décodé les chaînes : les
     * redécoder changerait « Promo %41 » en « Promo A » (#23799), d'où leur lecture telle quelle.
     */
    fun config(arguments: Bundle?): CallConfig = config(
        conversationId = arguments?.getString(CONVERSATION_ID_ARG),
        peerName = arguments?.getString(PEER_NAME_ARG),
        isVideo = arguments?.getBoolean(VIDEO_ARG),
        callId = arguments?.getString(CALL_ID_ARG),
        incoming = arguments?.getBoolean(INCOMING_ARG) ?: false,
        peerId = arguments?.getString(PEER_ID_ARG),
        isGroupConversation = arguments?.getBoolean(GROUP_ARG) ?: false,
        groupTitle = arguments?.getString(GROUP_TITLE_ARG),
    )

    /**
     * Rebuild the route that re-opens a still-in-flight call from the floating
     * pill (the minimise → tap-to-return round trip). An **outgoing** call
     * re-enters through [path]; an **incoming** one through [incoming] so its
     * server [CallConfig.callId] and non-outgoing direction survive the round trip.
     * Either way the Activity-scoped `CallViewModel` is reused on arrival, so the
     * screen's re-entrant `start()` is inert and the live call is left untouched.
     */
    fun reopen(config: CallConfig): String =
        if (config.isOutgoing) {
            path(
                conversationId = config.conversationId,
                peerName = config.peerName,
                isVideo = config.isVideo,
                isGroupConversation = config.isGroupConversation,
            )
        } else {
            incoming(
                callId = config.callId,
                conversationId = config.conversationId,
                callerName = config.peerName,
                isVideo = config.isVideo,
                callerId = config.peerId,
                isGroupConversation = config.isGroupConversation,
                groupTitle = config.groupTitle,
            )
        }

    /**
     * Re-dial route from a call-journal row: the natural "tap a past call to
     * call back" gesture. Threads the record's own conversation, its resolved
     * [CallRecord.displayName] and its media type straight into [path], so the
     * outgoing call re-initiates into the exact room — identical to a call
     * placed from the chat header. [isVideo] is the media the user picked in the
     * « Rappeler » menu or the detail sheet (the original call's by default).
     *
     * La conversation de groupe (#23708) se lit dans le type que le journal a gardé, par la règle unique du maillage :
     * `direct`, `dm` et un type absent ne déclarent rien, et la route reste celle d'avant.
     */
    fun redial(record: CallRecord, isVideo: Boolean = record.isVideo): String =
        path(
            conversationId = record.conversationId,
            peerName = record.displayName,
            isVideo = isVideo,
            isGroupConversation = GroupCallEvidence.fromConversationType(record.conversationType),
        )

    /**
     * « Réduire » (#17329, iOS `collapseIntoPip`): the call keeps running in the pill and the user is back
     * on the screen behind it — `null` means « pop the call ». With nothing behind the call, the conversation list.
     */
    fun minimizeFallback(hasScreenBehind: Boolean): String? = if (hasScreenBehind) null else Routes.CONVERSATIONS

    /**
     * Where « Conversation » (header, #17329) lands while the call keeps running: the call's chat when its
     * conversation is known, the conversation list otherwise. A blank id must never reach [Routes.chat] —
     * `chat/` matches no destination and `navigate` throws (an offer, a swap or a push that carries no room
     * used to crash the app).
     */
    fun openConversation(conversationId: String): String =
        if (conversationId.isBlank()) Routes.CONVERSATIONS else Routes.chat(conversationId)
}
