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
import me.meeshy.sdk.feedback.FeedbackToastCenter
import me.meeshy.sdk.model.feedback.FeedbackToastKind

/**
 * Porte de « Rejoindre » depuis la liste et le fil (#25892, iOS `LiveCallJoiner`) : la sonde passe, puis la navigation
 * — jamais l'inverse. Un second toucher pendant la sonde est ignoré.
 */
@HiltViewModel
class RejoinCallViewModel @Inject constructor(
    activeCalls: ActiveCallRepository,
    private val toasts: FeedbackToastCenter,
    @ApplicationContext private val context: Context,
) : ViewModel() {
    private val gate = RejoinCallGate(activeCalls::probeFor)
    private var pending: Job? = null

    fun rejoin(callId: String, conversationId: String, onConfirmed: () -> Unit) {
        if (pending?.isActive == true) return
        pending = viewModelScope.launch {
            when (gate.resolve(callId, conversationId)) {
                RejoinOutcome.JOIN -> onConfirmed()
                RejoinOutcome.ENDED -> toasts.show(context.getString(R.string.call_join_ended), FeedbackToastKind.INFO)
                RejoinOutcome.FAILED -> toasts.show(context.getString(R.string.call_join_failed), FeedbackToastKind.ERROR)
            }
        }
    }
}
