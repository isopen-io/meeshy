package me.meeshy.app.chat

import androidx.compose.runtime.staticCompositionLocalOf
import dagger.Binds
import dagger.Module
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import dagger.multibindings.IntoSet
import javax.inject.Inject
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import me.meeshy.core.kernel.kept.KernelKeptFacts
import me.meeshy.core.kernel.kept.KernelKeptGate
import me.meeshy.core.kernel.kept.KernelKeptRefusal
import me.meeshy.core.kernel.kept.KernelKeptSource
import me.meeshy.core.kernel.kept.reading
import me.meeshy.core.kernel.kept.recheck
import me.meeshy.sdk.chat.LocallyHiddenMessagesStore
import me.meeshy.sdk.chat.RoomStarredSource
import me.meeshy.sdk.conversation.ConversationOpeningMemory
import me.meeshy.sdk.conversation.LocalMessage
import me.meeshy.sdk.conversation.LocalSendState
import me.meeshy.sdk.lang.ReaderPrism
import me.meeshy.sdk.lang.displayed
import me.meeshy.sdk.media.LocalMediaCaches
import me.meeshy.sdk.model.ApiMessage
import me.meeshy.sdk.model.ObjectIdGuard
import me.meeshy.sdk.net.MeeshyConfig
import me.meeshy.sdk.poll.PollGateway
import me.meeshy.sdk.session.SessionRepository
import me.meeshy.sdk.socket.MessageSocketManager
import me.meeshy.sdk.translation.TranslationDisplay.ContentKind
import me.meeshy.sdk.util.resolveMediaUrl

/**
 * GARDER UN MESSAGE ENTIER (#26055, miroir de `KernelKeptThread` et `KernelKeptSource.reading`, iOS) — un message du fil
 * ouvert peut-il entrer au Kernel, et que sait-on de lui au geste ? Lu dans l'état LOCAL : le serveur saurait sinon lequel on
 * garde. Seules les réponses d'un sondage pas encore là se lisent, par la route de sa carte (#26612).
 */
class ChatKernelKeepController @Inject constructor(
    private val stored: RoomStarredSource,
    private val hidden: LocallyHiddenMessagesStore,
    private val opening: ConversationOpeningMemory,
    private val session: SessionRepository,
    private val polls: PollGateway,
    private val config: MeeshyConfig,
    private val messageSocketManager: MessageSocketManager,
) : ChatController {

    internal var nowMillis: () -> Long = { System.currentTimeMillis() }

    /** Ce vocal traduit est-il déjà ENTIER sur l'appareil ? Le geste n'en télécharge aucun. */
    internal var isOnDevice: (String) -> Boolean = { url ->
        runCatching { LocalMediaCaches.open(url, AUDIO_KIND)?.use { true } }.getOrNull() ?: false
    }

    private val _gone = MutableStateFlow(emptySet<String>())

    /** Les messages de cette conversation retirés ou échus depuis l'ouverture du fil, qu'il les ait chargés ou non. */
    val gone: StateFlow<Set<String>> = _gone.asStateFlow()

    private var host: ChatControllerHost? = null

    override fun attach(host: ChatControllerHost) {
        this.host = host
        val conversationId = host.conversationId
        host.scope.launch {
            messageSocketManager.messageDeleted.collect { if (it.conversationId == conversationId) _gone.update { known -> known + it.messageId } }
        }
        host.scope.launch {
            messageSocketManager.messageExpired.collect { if (it.conversationId == conversationId) _gone.update { known -> known + it.messageId } }
        }
    }

    /**
     * Le message figé avec tout ce que le fil en sait ; `null` : il ne se garde pas, et le verbe n'est offert nulle part. Un
     * type que cette version ne connaît pas se propose quand même : son refus dit quoi faire.
     */
    fun source(messageId: String): KernelKeptSource? {
        val host = host ?: return null
        val message = keepable(messageId) ?: return null
        return KernelKeptSource(
            message = message,
            authorName = authorOf(message),
            quoted = message.replyTo?.id?.let { quoted -> host.messages.value.firstOrNull { it.message.id == quoted }?.message },
            poll = polls.polls.value[messageId],
            readPoll = { polls.read(host.conversationId, messageId) },
            preferredLanguages = ReaderPrism.displayed(session.currentUser.value, ContentKind.MESSAGE, host.conversationId),
            conversationTitle = host.uiState.value.conversationTitle,
            conversationType = opening.conversation(host.conversationId)?.type,
            wasE2EE = host.uiState.value.isEndToEnd,
            resolve = { resolveMediaUrl(it, config.apiBaseUrl) },
            isOnDevice = isOnDevice,
            recheck = recheckOf(messageId, host.conversationId, stored, hidden, nowMillis),
        )
    }

    private fun keepable(messageId: String): ApiMessage? {
        val host = host ?: return null
        val local = host.messages.value.firstOrNull { it.message.id == messageId } ?: return null
        val facts = KernelKeptFacts.reading(
            local.message,
            isSent = local.isSent,
            hasAccess = opening.conversation(host.conversationId) != null,
            nowEpochMs = nowMillis(),
        )
        val refusal = KernelKeptGate.refusal(facts)
        return local.message.takeIf { refusal == null || refusal == KernelKeptRefusal.UNKNOWN_TYPE }
    }

    private val LocalMessage.isSent: Boolean
        get() = sendState == LocalSendState.SYNCED && !ObjectIdGuard.isLocalId(message.id)

    /** L'auteur tel que l'écran le nomme ; vide, le Kernel dit « Auteur inconnu ». */
    private fun authorOf(message: ApiMessage): String {
        val sender = message.sender
        val me = session.currentUser.value?.takeIf { it.id == (sender?.resolvedUserId ?: message.senderId) }
        return listOf(me?.effectiveDisplayName, sender?.displayName, sender?.user?.displayName, sender?.username, sender?.user?.username)
            .firstOrNull { !it.isNullOrBlank() }.orEmpty()
    }
}

/**
 * Avant de lire les fichiers, puis juste avant la validation : la fiche STOCKÉE tranche, même le fil refermé. Supprimé,
 * masqué, conversation quittée, ou fiche illisible : rien ne se garde.
 */
private fun recheckOf(
    messageId: String,
    conversationId: String,
    stored: RoomStarredSource,
    hidden: LocallyHiddenMessagesStore,
    nowMillis: () -> Long,
): suspend () -> KernelKeptRefusal? = {
    try {
        val message = stored.message(messageId)?.takeUnless { hidden.hidden.value.isHidden(messageId) }
        KernelKeptGate.recheck(message, hasAccess = stored.conversation(conversationId) != null, nowEpochMs = nowMillis())
    } catch (cancelled: CancellationException) {
        throw cancelled
    } catch (_: Exception) {
        KernelKeptRefusal.GONE
    }
}

/** Ce que le fil sait garder entier, fourni par l'écran de conversation ; `null` hors d'un fil (aperçus, rendus de test). */
internal val LocalChatKernelKeep = staticCompositionLocalOf<ChatKernelKeepController?> { null }

@Module
@InstallIn(SingletonComponent::class)
abstract class ChatKernelKeepControllerModule {

    @Binds
    @IntoSet
    abstract fun controller(impl: ChatKernelKeepController): ChatController
}
