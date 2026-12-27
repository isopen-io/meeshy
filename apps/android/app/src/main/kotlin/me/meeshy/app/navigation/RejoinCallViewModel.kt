package me.meeshy.app.navigation

import android.content.Context
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import dagger.hilt.android.lifecycle.HiltViewModel
import dagger.hilt.android.qualifiers.ApplicationContext
import javax.inject.Inject
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch
import me.meeshy.app.R
import me.meeshy.sdk.call.ActiveCallRepository
import me.meeshy.sdk.conversation.ConversationLivePatcher
import me.meeshy.sdk.feedback.FeedbackToastCenter
import me.meeshy.sdk.model.call.LiveCallJoin
import me.meeshy.sdk.model.call.LiveCallJoinVerdict
import me.meeshy.sdk.model.feedback.FeedbackToastKind

/**
 * Porte de « Rejoindre » depuis la liste et le fil (#25892, iOS `LiveCallJoiner`) : la sonde passe, puis la navigation
 * — jamais l'inverse ([LiveCallJoin]). Un appel trouvé fini est dit, quitte sa ligne (et [rejoin]`.onEnded` laisse le
 * fil retirer le sien) ; une sonde sans réponse est dite, la ligne garde son appel. Un second toucher pendant la sonde
 * est ignoré.
 */
@HiltViewModel
class RejoinCallViewModel @Inject constructor(
    private val activeCalls: ActiveCallRepository,
    private val patcher: ConversationLivePatcher,
    private val toasts: FeedbackToastCenter,
    @ApplicationContext private val context: Context,
) : ViewModel() {
    private var pending: Job? = null

    fun rejoin(callId: String, conversationId: String, onConfirmed: () -> Unit, onEnded: () -> Unit = {}) {
        if (pending?.isActive == true) return
        pending = viewModelScope.launch {
            when (LiveCallJoin.verdict(callId, conversationId, activeCalls.probeFor(conversationId))) {
                LiveCallJoinVerdict.JOIN -> onConfirmed()
                LiveCallJoinVerdict.ENDED -> {
                    toasts.show(context.getString(R.string.call_join_ended), FeedbackToastKind.INFO)
                    patcher.applyCallEnded(conversationId, callId)
                    onEnded()
                }
                LiveCallJoinVerdict.FAILED ->
                    toasts.show(context.getString(R.string.call_join_failed), FeedbackToastKind.ERROR)
            }
        }
    }
}
