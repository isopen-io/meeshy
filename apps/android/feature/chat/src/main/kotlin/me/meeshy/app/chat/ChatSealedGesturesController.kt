package me.meeshy.app.chat

import dagger.Binds
import dagger.Module
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import dagger.multibindings.IntoSet
import javax.inject.Inject
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import me.meeshy.sdk.e2ee.libsignal.EndToEndGesture
import me.meeshy.sdk.e2ee.libsignal.EndToEndThreadAccess

/**
 * #14618 — épingler et supprimer pour tous dans un tête-à-tête chiffré de bout en bout : le geste part en signal chiffré,
 * jamais par la file en clair. Refusé (hors ligne, correspondant injoignable), il se reprend et [refusals] avance.
 */
class ChatSealedGesturesController @Inject constructor(private val endToEnd: EndToEndThreadAccess) : ChatController {
    private val _refusals = MutableStateFlow(0)
    val refusals: StateFlow<Int> = _refusals.asStateFlow()

    private var host: ChatControllerHost? = null

    override fun attach(host: ChatControllerHost) {
        this.host = host
    }

    fun setPinned(messageId: String, pinned: Boolean) = perform(EndToEndGesture.Pin(messageId, pinned))

    fun deleteForEveryone(messageId: String) = perform(EndToEndGesture.DeleteForEveryone(messageId))

    private fun perform(gesture: EndToEndGesture) {
        val host = host ?: return
        val state = host.uiState.value
        val peer = state.directPeerUserId?.takeIf { state.endToEndTextOpen } ?: return
        val performed = endToEnd.perform(host.conversationId, peer, gesture)
        host.scope.launch {
            if (!performed.await()) _refusals.update { it + 1 }
        }
    }
}

@Module
@InstallIn(SingletonComponent::class)
abstract class ChatSealedGesturesControllerModule {

    @Binds
    @IntoSet
    abstract fun controller(impl: ChatSealedGesturesController): ChatController
}
