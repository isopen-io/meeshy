package me.meeshy.sdk.socket

import dagger.Binds
import dagger.Module
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import me.meeshy.sdk.model.presence.PeekingCommand
import me.meeshy.sdk.model.presence.PeekingInput
import me.meeshy.sdk.model.presence.PeekingReporterLaw
import me.meeshy.sdk.model.presence.PeekingReporterState
import me.meeshy.sdk.model.socket.SocketEventNames
import org.json.JSONObject
import javax.inject.Inject
import javax.inject.Singleton

/** Ce qu'un aperçu de conversation dit de lui-même : il paraît, il disparaît. Rien d'autre ne l'interrompt. */
interface ConversationPeekReporting {
    fun previewShown(conversationId: String)

    fun previewHidden(conversationId: String)
}

/**
 * « J'épie cette conversation » (#26259), côté ÉMISSION : un aperçu (appui long, bannière tirée) est à l'écran, au
 * premier plan. La décision est la loi pure [PeekingReporterLaw] ; cette classe tient l'état et émet. Le jumeau de
 * [ConversationViewingReporter], qui dit l'ouverture RÉELLE : un aperçu ne marque rien lu et n'ouvre rien.
 */
@Singleton
class ConversationPeekingReporter @Inject constructor(
    private val socketManager: SocketManager,
) : ConversationPeekReporting {
    private val lock = Any()
    private var state = PeekingReporterState()
    private val _announced = MutableStateFlow<String?>(null)

    /** La conversation que le serveur doit croire épiée ; pilote le renouvellement. */
    val announced: StateFlow<String?> = _announced.asStateFlow()

    override fun previewShown(conversationId: String) = dispatch(PeekingInput.Shown(conversationId))

    override fun previewHidden(conversationId: String) = dispatch(PeekingInput.Hidden(conversationId))

    /** Le lecteur a agi DANS la conversation depuis l'aperçu : il y est entré, il ne l'épie plus. */
    fun conversationEntered(conversationId: String) = dispatch(PeekingInput.Entered(conversationId))

    fun setForeground(isForeground: Boolean) = dispatch(PeekingInput.Foreground(isForeground))

    /** Le battement, et la ré-annonce après une (re)connexion : le serveur a tout oublié. */
    fun renew() = dispatch(PeekingInput.Renewed)

    private fun dispatch(input: PeekingInput) = synchronized(lock) {
        val step = PeekingReporterLaw.reduce(state, input)
        state = step.state
        _announced.value = step.state.announced
        step.commands.forEach(::emit)
    }

    private fun emit(command: PeekingCommand) {
        if (!socketManager.isConnected) return
        val event = when (command) {
            is PeekingCommand.Start -> SocketEventNames.PEEKING_START
            is PeekingCommand.Stop -> SocketEventNames.PEEKING_STOP
        }
        socketManager.emit(event, JSONObject().put("conversationId", command.conversationId))
    }
}

@Module
@InstallIn(SingletonComponent::class)
internal interface ConversationPeekReportingModule {
    @Binds
    fun bindsConversationPeekReporting(impl: ConversationPeekingReporter): ConversationPeekReporting
}
