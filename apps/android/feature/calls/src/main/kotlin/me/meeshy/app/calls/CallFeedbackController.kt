package me.meeshy.app.calls

import android.content.Context
import dagger.Binds
import dagger.Module
import dagger.Provides
import dagger.hilt.InstallIn
import dagger.hilt.android.qualifiers.ApplicationContext
import dagger.hilt.components.SingletonComponent
import dagger.multibindings.IntoSet
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import me.meeshy.sdk.model.call.CallEndReason
import me.meeshy.sdk.model.call.CallFeedbackPolicy
import me.meeshy.sdk.model.call.CallQualityFeedback
import me.meeshy.sdk.model.call.CallState
import me.meeshy.sdk.socket.CallSocialSignalManager
import javax.inject.Inject
import javax.inject.Singleton
import kotlin.random.Random

/** La demande de note posée à la fin d'un appel : de quoi l'écrire, jamais de quoi la décider. */
data class CallFeedbackPrompt(
    val callId: String,
    val peerName: String,
    val isVideo: Boolean,
)

/** La date de la dernière demande, qui borne la fréquence : un confort par appareil, jamais synchronisé. */
interface CallFeedbackLedger {
    fun lastPromptAtMs(): Long?

    fun recordPrompt(atMs: Long)
}

/** Le tirage au hasard de la règle, dans `[0, 1)` : injecté pour qu'un témoin le fixe. */
fun interface CallFeedbackDice {
    fun roll(): Double
}

/** Ce qui sort de la note : `call:quality-feedback`. */
fun interface CallFeedbackEmitter {
    fun emit(feedback: CallQualityFeedback)
}

/**
 * La note d'après-appel, jumelle de iOS `CallFeedbackViewModel` : suit l'appel (reprise, lien dégradé), tire la
 * demande à la fin selon [CallFeedbackPolicy], et l'envoie en un geste. Elle vit hors de l'écran d'appel — qui se
 * ferme à la fin — et se lit sur [prompt], que la couche racine montre quand l'appareil est au repos.
 */
@Singleton
class CallFeedbackController @Inject constructor(
    private val ledger: CallFeedbackLedger,
    private val emitter: CallFeedbackEmitter,
    private val dice: CallFeedbackDice,
    private val clock: CallClock,
) : CallFeatureController {

    private val _prompt = MutableStateFlow<CallFeedbackPrompt?>(null)
    val prompt: StateFlow<CallFeedbackPrompt?> = _prompt.asStateFlow()

    private var troubled = false
    private var connectedAtElapsedMs: Long? = null

    override fun onTransition(previous: CallState, next: CallState, session: CallSessionInfo) {
        when (next) {
            is CallState.Reconnecting -> troubled = true
            is CallState.Connected -> if (connectedAtElapsedMs == null) connectedAtElapsedMs = clock.elapsedMs()
            is CallState.Ended -> callEnded(next.reason, session)
            is CallState.Idle -> Unit
            else -> if (!previous.isActive) callStarted()
        }
    }

    override fun onLinkDegraded(session: CallSessionInfo) {
        troubled = true
    }

    /** Un nouvel appel efface la demande en attente : la carte n'est jamais montrée par-dessus un autre appel. */
    private fun callStarted() {
        troubled = false
        connectedAtElapsedMs = null
        close()
    }

    private fun callEnded(reason: CallEndReason, session: CallSessionInfo) {
        val wasTroubled = troubled
        val startedAt = connectedAtElapsedMs
        troubled = false
        connectedAtElapsedMs = null
        if (session.callId.isBlank()) return
        val seconds = if (startedAt == null) 0L else (clock.elapsedMs() - startedAt) / MILLIS_PER_SECOND
        if (!CallFeedbackPolicy.shouldAsk(seconds, reason, wasTroubled, dice.roll())) return
        val now = clock.nowMs()
        if (!CallFeedbackPolicy.cooldownAllows(ledger.lastPromptAtMs(), now)) return
        ledger.recordPrompt(now)
        _prompt.value = CallFeedbackPrompt(session.callId, session.config.peerName, session.config.isVideo)
    }

    /** La note part, la carte se ferme. Une note d'un autre appel que celui qui est demandé est ignorée. */
    fun submit(feedback: CallQualityFeedback) {
        val current = _prompt.value ?: return
        if (feedback.callId != current.callId) return
        emitter.emit(feedback)
        close()
    }

    /** « Plus tard » ou l'expiration : on ferme sans rien envoyer. */
    fun dismiss() = close()

    private fun close() {
        _prompt.value = null
    }

    private companion object {
        const val MILLIS_PER_SECOND = 1000L
    }
}

/** La date de la dernière demande, dans les préférences de l'appareil. */
class PrefsCallFeedbackLedger(private val context: Context) : CallFeedbackLedger {
    private val prefs get() = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    override fun lastPromptAtMs(): Long? = prefs.takeIf { it.contains(KEY) }?.getLong(KEY, 0L)

    override fun recordPrompt(atMs: Long) {
        prefs.edit().putLong(KEY, atMs).apply()
    }

    private companion object {
        const val PREFS = "me.meeshy.call-feedback"
        const val KEY = "last-prompt-at-ms"
    }
}

@Module
@InstallIn(SingletonComponent::class)
interface CallFeedbackModule {
    @Binds
    @IntoSet
    fun bindCallFeedbackFeature(impl: CallFeedbackController): CallFeatureController
}

@Module
@InstallIn(SingletonComponent::class)
object CallFeedbackProvidesModule {
    @Provides
    @Singleton
    fun provideCallFeedbackLedger(@ApplicationContext context: Context): CallFeedbackLedger = PrefsCallFeedbackLedger(context)

    @Provides
    fun provideCallFeedbackDice(): CallFeedbackDice = CallFeedbackDice { Random.nextDouble() }

    @Provides
    fun provideCallFeedbackEmitter(social: CallSocialSignalManager): CallFeedbackEmitter =
        CallFeedbackEmitter { social.emitQualityFeedback(it) }
}
