package me.meeshy.app.calls

import javax.inject.Inject
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.emptyFlow
import kotlinx.coroutines.flow.onStart
import kotlinx.coroutines.launch
import me.meeshy.sdk.model.call.CallState
import me.meeshy.sdk.outbox.ConversationPlaintextVerdict
import me.meeshy.sdk.outbox.OutboxAdmissionVerdict
import timber.log.Timber

/** Le régime lu pour la conversation [conversationId] : scellée, claire, ou `null` tant qu'on ne sait pas. */
internal data class CallVoicemailReading(val conversationId: String = "", val sealed: Boolean? = null) {
    fun sealedIn(id: String): Boolean? = sealed.takeIf { conversationId == id }
}

/**
 * #24756 — l'appel sortant est-il passé vers une conversation chiffrée de bout en bout ? Lu dès la sonnerie, pour que
 * l'écran de fin le sache sans attendre (iOS `CallEndedVoicemail.unlessSealed`), et relu quand la conversation change.
 * La loi est la garde unique du clair ([ConversationPlaintextVerdict] : registre, cache, fil, puis serveur) : seul un
 * feu vert rend l'offre possible, l'attente et le refus de servir valent scellé. L'appel rangé, la lecture s'oublie et
 * la conversation n'est plus écoutée : rien ne survit à l'écran de fin.
 */
class CallVoicemailSeal internal constructor(
    private val verdicts: ConversationPlaintextVerdict = ConversationPlaintextVerdict { OutboxAdmissionVerdict.WAIT },
    private val changes: (String) -> Flow<Unit> = { emptyFlow() },
) {
    @Inject
    constructor(
        verdicts: ConversationPlaintextVerdict,
        regime: LedgerCallConversationRegime,
    ) : this(verdicts, regime::changes)

    private val _reading = MutableStateFlow(CallVoicemailReading())
    internal val reading: StateFlow<CallVoicemailReading> = _reading.asStateFlow()

    private var watching: Job? = null

    internal fun watch(scope: CoroutineScope, conversationId: String) {
        watching?.cancel()
        _reading.value = CallVoicemailReading(conversationId)
        if (conversationId.isBlank()) return
        watching = scope.launch {
            changes(conversationId).onStart { emit(Unit) }.collectLatest {
                _reading.value = CallVoicemailReading(conversationId, read(conversationId))
            }
        }
    }

    internal fun onTransition(state: CallState) {
        if (state !is CallState.Idle) return
        watching?.cancel()
        watching = null
        _reading.value = CallVoicemailReading()
    }

    private suspend fun read(conversationId: String): Boolean? =
        try {
            when (verdicts.verdictFor(conversationId)) {
                OutboxAdmissionVerdict.ADMIT -> false
                OutboxAdmissionVerdict.WITHHOLD -> true
                OutboxAdmissionVerdict.WAIT, OutboxAdmissionVerdict.UNREACHABLE -> null
            }
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (failure: Exception) {
            Timber.w(failure, "voicemail offer withheld: conversation regime unreadable")
            null
        }
}
