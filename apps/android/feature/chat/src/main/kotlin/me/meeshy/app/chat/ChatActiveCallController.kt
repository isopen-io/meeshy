package me.meeshy.app.chat

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.launch
import me.meeshy.sdk.model.ApiConversation
import me.meeshy.sdk.model.call.ActiveCallRow
import me.meeshy.sdk.model.call.ActiveCallRowLaw
import me.meeshy.sdk.model.call.ActiveCallSession
import me.meeshy.sdk.model.call.ActiveCallStep

/**
 * L'appel en cours du fil (« Rejoindre » de l'en-tête). La LIGNE de la conversation l'annonce ; [probe]
 * (`GET /conversations/:id/active-call`) en lit les participants, ou répond quand la ligne ne le peut pas — la loi est
 * [ActiveCallRowLaw] (#26649). Une sonde en échec rend `null` : l'écran n'est jamais cassé par elle.
 */
internal class ChatActiveCallController(
    private val scope: CoroutineScope,
    private val state: ChatStateAccess,
    private val rows: Flow<ApiConversation?>,
    private val isRealtimeConnected: () -> Boolean,
    private val probe: suspend () -> ActiveCallSession?,
) {
    private var row: ActiveCallRow? = null
    private var asking: Job? = null
    private var hasResumed = false

    fun start() {
        scope.launch {
            rows.map(ActiveCallRow::of).distinctUntilChanged().collect { next ->
                val previous = row
                row = next
                follow(ActiveCallRowLaw.onRow(previous, next, isRealtimeConnected()))
            }
        }
    }

    /** L'écran revient (de l'appel, d'un autre écran, de l'arrière-plan) ; le premier passage est l'ouverture. */
    fun onResumed() {
        val isOpening = !hasResumed
        hasResumed = true
        val isCallKnown = row?.callId != null || state.value.activeCall != null
        if (ActiveCallRowLaw.onResume(isOpening, isCallKnown, isRealtimeConnected()) == ActiveCallStep.ASK) refresh()
    }

    /** Demande l'appel à la passerelle ; une demande déjà en vol y répond. */
    fun refresh() {
        if (asking?.isActive != true) ask()
    }

    /** L'appel vient d'être trouvé fini par une sonde : l'en-tête le retire, sans en envoyer une seconde. */
    fun ended() = follow(ActiveCallStep.CLEAR)

    private fun follow(step: ActiveCallStep) = when (step) {
        ActiveCallStep.ASK -> ask()
        ActiveCallStep.CLEAR -> {
            asking?.cancel()
            state.update { it.copy(activeCall = null) }
        }
        ActiveCallStep.KEEP -> Unit
    }

    private fun ask() {
        asking?.cancel()
        asking = scope.launch {
            val active = probe()
            ensureActive()
            state.update { it.copy(activeCall = active) }
        }
    }
}
