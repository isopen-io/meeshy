package me.meeshy.app.chat

import androidx.compose.runtime.staticCompositionLocalOf
import dagger.Binds
import dagger.Module
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import dagger.multibindings.IntoSet
import javax.inject.Inject
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import me.meeshy.sdk.model.ClientIdFormat
import me.meeshy.sdk.model.poll.PollComposition
import me.meeshy.sdk.model.poll.PollCreateOutcome
import me.meeshy.sdk.model.poll.PollDraft
import me.meeshy.sdk.poll.PollGateway

/**
 * LE SONDAGE DANS LE FIL (#21277) — ce que l'écran de conversation fait d'un sondage : la tuile du « + » n'existe que
 * hors bout en bout ([offered]), et la feuille de création tient son brouillon ici ([composition]) pour survivre à une
 * rotation. L'envoi passe par [PollGateway.create] ; la bulle arrive ensuite par `message:new`, comme tout message.
 */
class ChatPollController @Inject constructor(
    private val gateway: PollGateway,
) : ChatController {

    /** Tire l'identifiant client d'une feuille, UNE fois à son ouverture. */
    internal var newClientMessageId: () -> String = { ClientIdFormat.newCid() }

    private var host: ChatControllerHost? = null

    private val _offered = MutableStateFlow(false)

    /** La tuile « Sondage » est offerte : faux dans une conversation chiffrée de bout en bout. */
    val offered: StateFlow<Boolean> = _offered.asStateFlow()

    private val _composition = MutableStateFlow<PollComposition?>(null)

    /** La feuille de création ouverte, ou `null`. */
    val composition: StateFlow<PollComposition?> = _composition.asStateFlow()

    override fun attach(host: ChatControllerHost) {
        this.host = host
        _offered.value = PollComposition.offeredIn(host.uiState.value.isEndToEnd)
        host.scope.launch {
            host.uiState
                .map { PollComposition.offeredIn(it.isEndToEnd) }
                .distinctUntilChanged()
                .collect { isOffered ->
                    _offered.value = isOffered
                    if (!isOffered) _composition.value = null
                }
        }
    }

    /** La tuile « Sondage » : ouvre la feuille sur un brouillon vide ; une feuille déjà ouverte garde le sien. */
    fun open() {
        if (!_offered.value) return
        _composition.update { it ?: PollComposition(clientMessageId = newClientMessageId()) }
    }

    fun edit(transform: (PollDraft) -> PollDraft) {
        _composition.update { it?.edited(transform) }
    }

    fun dismiss() {
        _composition.value = null
    }

    /** « Envoyer » : un brouillon prêt part une fois ; un refus ou une coupure le garde et le dit. */
    fun send() {
        val host = host ?: return
        val current = _composition.value ?: return
        if (!current.canSend) return
        val request = current.request() ?: return
        if (!PollComposition.offeredIn(host.uiState.value.isEndToEnd)) {
            _composition.value = current.settled(PollCreateOutcome.REFUSED)
            return
        }
        _composition.value = current.sendingStarted()
        host.scope.launch {
            val outcome = gateway.create(host.conversationId, request)
            _composition.update { open ->
                if (open != null && open.clientMessageId == current.clientMessageId) open.settled(outcome) else open
            }
        }
    }
}

/** Le sondage du fil, fourni par l'écran de conversation ; `null` hors d'un fil (aperçus, rendus de test). */
internal val LocalChatPolls = staticCompositionLocalOf<ChatPollController?> { null }

@Module
@InstallIn(SingletonComponent::class)
abstract class ChatPollControllerModule {

    @Binds
    @IntoSet
    abstract fun controller(impl: ChatPollController): ChatController
}
