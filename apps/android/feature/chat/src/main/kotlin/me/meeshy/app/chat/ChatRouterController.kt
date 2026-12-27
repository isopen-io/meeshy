package me.meeshy.app.chat

import dagger.Binds
import dagger.Module
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import dagger.multibindings.IntoSet
import javax.inject.Inject
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.FlowCollector
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.flow
import me.meeshy.sdk.chat.ChatRouterBus
import me.meeshy.sdk.model.navigation.ChatRouterDelivery
import me.meeshy.sdk.model.navigation.ReplyContextRequest

/** Ce que le routeur demande au fil ouvert, appliqué par l'écran. */
sealed interface ChatRouterEvent {
    data class Highlight(val messageId: String) : ChatRouterEvent
    data object OpenSearch : ChatRouterEvent
}

/**
 * Les demandes du routeur au fil ouvert (iOS `ConversationRouterWatch`) : atterrir sur un message, ouvrir la recherche,
 * contexte de réponse. Ramassées à l'ouverture ET à chaud (le fil est déjà visible quand la demande arrive), UNE fois
 * et seulement pour CETTE conversation : la demande d'une autre n'est ni consommée ni brûlée. C'est l'écran VISIBLE qui
 * les ramasse, en collectant [events] : la même conversation, empilée sous une autre page, ne lui prend rien.
 */
class ChatRouterController @Inject constructor(
    private val bus: ChatRouterBus,
) : ChatController {

    private var conversationId: String? = null

    /** Les événements à appliquer, dans l'ordre : atterrissage puis recherche. */
    val events: Flow<ChatRouterEvent> = flow {
        val shown = conversationId ?: return@flow
        bus.state.collect { deliver(bus.consume(shown)) }
    }

    private val _replyContext = MutableStateFlow<ReplyContextRequest?>(null)

    /** Le contexte de réponse reçu (story, humeur), tenu jusqu'à ce que le composeur le prenne. */
    val replyContext: StateFlow<ReplyContextRequest?> = _replyContext.asStateFlow()

    fun replyContextTaken() {
        _replyContext.value = null
    }

    override fun attach(host: ChatControllerHost) {
        conversationId = host.conversationId
    }

    private suspend fun FlowCollector<ChatRouterEvent>.deliver(delivery: ChatRouterDelivery) {
        delivery.replyContext?.let { _replyContext.value = it }
        delivery.highlightMessageId?.let { emit(ChatRouterEvent.Highlight(it)) }
        if (delivery.openSearch) emit(ChatRouterEvent.OpenSearch)
    }
}

@Module
@InstallIn(SingletonComponent::class)
abstract class ChatRouterControllerModule {

    @Binds
    @IntoSet
    abstract fun controller(impl: ChatRouterController): ChatController
}
