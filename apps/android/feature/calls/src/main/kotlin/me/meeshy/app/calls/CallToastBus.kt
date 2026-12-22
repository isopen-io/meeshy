package me.meeshy.app.calls

import dagger.Binds
import dagger.Module
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import dagger.multibindings.IntoSet
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import me.meeshy.sdk.model.call.CallPlaque
import me.meeshy.sdk.model.call.CallPlaqueQueue
import me.meeshy.sdk.model.call.CallState
import me.meeshy.ui.component.FeedbackKind
import javax.inject.Inject
import javax.inject.Singleton

/** A local-action feedback: the result of something the user just did during a call. */
data class CallToast(
    val message: String,
    val kind: FeedbackKind = FeedbackKind.Info,
    /** Ce que fait un toucher sur le toast (ouvrir les Paramètres…) ; `null` : le toast n'est qu'un message. */
    val onTap: (() -> Unit)? = null,
    /** `null` : un identifiant par texte ; [CallToastBus.CONTROL_NOTICE_ID] : le mot d'un contrôle, qui remplace le précédent. */
    val id: String? = null,
)

/**
 * The way to tell the user something about the call from OUTSIDE the UI — a controller, a handler, a worker.
 * #24220 : everything lands on THE PLAQUE ([CallPlaqueQueue], mirror of iOS `CallPlaque`), the one place of the
 * bottom bar, one at a time, in a queue. A local-action [CallToast] is an announcement ([post]); a question the
 * user must answer is a request, posted as a [CallPlaque] ([post]) and answered through [answer].
 *
 *  - **Kept without a collector.** A plaque posted while the call screen is not composed (rotation, the call
 *    minimised) waits in [plaques] and is shown when the host returns.
 *  - **No stutter.** The same text is not repeated within [DEDUPE_WINDOW_MS], and the same id never queues twice
 *    (the law replaces its words): a handler that fails on every retry tells the user once, not ten times.
 *  - **Bounded.** Past [MAX_PENDING] waiting plaques a new announcement is dropped; a request is never refused.
 *  - **One call.** The queue and every pending action empty when the call ends (iOS `CallControlsController.callEnded`):
 *    nothing of a call spills over the next one, and no answer outlives the call that asked.
 */
@Singleton
class CallToastBus @Inject constructor(
    private val clock: CallClock,
) : CallFeatureController {
    private val queue = MutableStateFlow(CallPlaqueQueue())

    /** What a tap on an announcement does (open the Settings…), by plaque id; dropped with the plaque. */
    private val taps = HashMap<String, () -> Unit>()

    /** Who gets the answer of a request or a wait (`true` accepts, `false` declines or cancels), by plaque id. */
    private val answers = HashMap<String, (Boolean) -> Unit>()

    /** When each text was last let through, pruned to the dedupe window on every post. */
    private val recent = LinkedHashMap<String, Long>()

    /** The queue of the plaque; its [CallPlaqueQueue.current] is what the host shows. */
    val plaques: StateFlow<CallPlaqueQueue> = queue.asStateFlow()

    /** Queues [toast] as an announcement. `false` when it is blank, repeats a text shown under [DEDUPE_WINDOW_MS] ago, or the queue is full. */
    fun post(toast: CallToast): Boolean {
        if (toast.message.isBlank()) return false
        if (!admit(toast.message)) return false
        val plaque = CallPlaque(id = toast.id ?: "toast:${toast.message}", text = toast.message, urgent = toast.kind == FeedbackKind.Error)
        return enqueue(plaque, bounded = true, actions = taps, action = toast.onTap)
    }

    /**
     * Queues a plaque of its own (a request, a wait). The same id replaces the previous one. [onAnswer] gets the
     * user's choice once ([answer]); a plaque closed otherwise ([dismiss]) never answers.
     */
    fun post(plaque: CallPlaque, onAnswer: ((Boolean) -> Unit)? = null): Boolean {
        if (plaque.text.isBlank()) return false
        return enqueue(plaque, bounded = !plaque.isRequest, actions = answers, action = onAnswer)
    }

    /** Ordered last: whatever another controller posts as the call ends is swept with the rest. */
    override val order: Int get() = Int.MAX_VALUE

    override fun onTransition(previous: CallState, next: CallState, session: CallSessionInfo) {
        if (previous.isActive && !next.isActive) clear()
    }

    override fun onCleared() = clear()

    /** The plaque [id] leaves — answered, closed, or its four seconds elapsed. */
    fun dismiss(id: String) {
        synchronized(taps) {
            taps.remove(id)
            answers.remove(id)
        }
        queue.update { it.dismissing(id) }
    }

    /** The user answered the request or the wait [id]: its poster hears it, then the plaque closes. */
    fun answer(id: String, accepted: Boolean) {
        val onAnswer = synchronized(taps) { answers[id] }
        dismiss(id)
        onAnswer?.invoke(accepted)
    }

    /** Whether a tap on the announcement [id] does something — a plaque that answers a tap with nothing does not claim to be a button. */
    fun isTappable(id: String): Boolean = synchronized(taps) { id in taps }

    /** A tap on the plaque [id]: runs its action, if any, and closes it. `false` when it had none. */
    fun activate(id: String): Boolean {
        val tap = synchronized(taps) { taps[id] } ?: return false
        dismiss(id)
        tap()
        return true
    }

    /** #25690 — le mot d'un contrôle (iOS `controls.notice`, web `CONTROL_NOTICE_PLAQUE_ID`) : un seul identifiant, le suivant remplace le précédent. */
    fun error(message: String): Boolean = post(CallToast(message, FeedbackKind.Error, id = CONTROL_NOTICE_ID))

    fun success(message: String): Boolean = post(CallToast(message, FeedbackKind.Success, id = CONTROL_NOTICE_ID))

    fun info(message: String): Boolean = post(CallToast(message, FeedbackKind.Info, id = CONTROL_NOTICE_ID))

    /**
     * The action of [plaque] is set BEFORE the queue emits it, so the first frame that shows the plaque already knows
     * what a tap or an answer does; it is withdrawn when the queue refuses the plaque.
     */
    private fun <A> enqueue(plaque: CallPlaque, bounded: Boolean, actions: HashMap<String, A>, action: A?): Boolean {
        val previous = synchronized(taps) { if (action == null) actions.remove(plaque.id) else actions.put(plaque.id, action) }
        var queued = false
        queue.update { current ->
            val replaces = plaque.id in current.ids()
            queued = !bounded || replaces || current.count < MAX_PENDING
            if (queued) current.enqueuing(plaque) else current
        }
        if (!queued) synchronized(taps) { if (previous == null) actions.remove(plaque.id) else actions[plaque.id] = previous }
        return queued
    }

    private fun clear() {
        synchronized(taps) {
            taps.clear()
            answers.clear()
        }
        queue.value = CallPlaqueQueue()
    }

    private fun admit(message: String): Boolean = synchronized(recent) {
        val now = clock.elapsedMs()
        recent.values.removeAll { now - it >= DEDUPE_WINDOW_MS }
        if (message in recent) return@synchronized false
        recent[message] = now
        true
    }

    companion object {
        /** The same text is not shown twice under this delay. */
        const val DEDUPE_WINDOW_MS = 2_000L

        const val MAX_PENDING = 8

        const val CONTROL_NOTICE_ID = "controls.notice"
    }
}

@Module
@InstallIn(SingletonComponent::class)
interface CallToastBusModule {
    @Binds
    @IntoSet
    fun bindCallToastBusFeature(impl: CallToastBus): CallFeatureController
}
