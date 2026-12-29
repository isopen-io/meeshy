package me.meeshy.app.chat

import androidx.compose.runtime.staticCompositionLocalOf
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import me.meeshy.sdk.model.conversationoptions.ConversationTranslationChoice
import me.meeshy.sdk.translation.ConversationTranslationOffer
import me.meeshy.sdk.translation.TranslationDisplaySettings
import me.meeshy.sdk.translation.TranslationEngineDecision

/**
 * **Une visite du fil, et son offre de tout traduire (#26427)** : ce que la loi laisse à l'hôte. Le compte des suites
 * distinctes traduites d'un geste, la mémoire de la conversation, l'horloge de la confirmation. Chaque geste passe par
 * [ConversationTranslationOffer.step], et ce qu'elle rend s'applique tel quel.
 *
 * L'offre n'est proposée que si une bande est à l'écran pour la montrer : barre repliée, fil en lecture seule ou sélection
 * en cours, l'occasion passe sans être consommée. Jumeau de `ConversationTranslationVisit` (iOS). Un seul fil d'exécution :
 * celui de l'écran.
 */
internal class ChatTranslationVisit(
    private val scope: CoroutineScope,
    private val port: Port,
    private val nowMillis: () -> Long = System::currentTimeMillis,
) {
    enum class Gesture { ACTIVATE, UNDO, TYPED, SENT, CLOSED }

    /** Ce que la visite lit et écrit hors d'elle. */
    interface Port {
        fun settings(): TranslationDisplaySettings.Settings
        fun wasShown(): Boolean
        fun remember()

        /** `false` : le réglage n'a pas pu s'écrire. */
        suspend fun write(choice: ConversationTranslationChoice): Boolean
    }

    private val mutableOffer = MutableStateFlow<ConversationTranslationOffer>(ConversationTranslationOffer.None)
    val offer: StateFlow<ConversationTranslationOffer> = mutableOffer.asStateFlow()

    private val suites = HashMap<String, Int>()
    private var suiteCount = 0
    private var isBandOnScreen = false
    private var isUnannounced = false
    private var activatedAt: Long? = null
    private var deadline: Job? = null

    /** Un geste vient de traduire tout ou partie de cette suite, dite par ses messages. */
    fun translated(suite: List<String>, engine: TranslationEngineDecision) {
        if (suite.isEmpty()) return
        count(suite)
        if (!isBandOnScreen) return
        val settings = port.settings()
        apply(
            ConversationTranslationOffer.Event.SuiteTranslated(
                ConversationTranslationOffer.Input(suiteCount, settings.conversation, settings.account, port.wasShown(), engine),
            ),
        )
    }

    fun tell(gesture: Gesture) = when (gesture) {
        Gesture.ACTIVATE -> nowMillis().let { now ->
            activatedAt = now
            apply(ConversationTranslationOffer.Event.Activate(now))
        }
        Gesture.UNDO -> nowMillis().let { now ->
            // Le second toucher d'un double toucher sur « Activer » tombe sur « Annuler », qui vient de prendre sa place.
            val isDoubleTap = activatedAt?.let { now - it < DOUBLE_TAP_GUARD_MILLIS } == true
            if (!isDoubleTap) apply(ConversationTranslationOffer.Event.Undo(now))
        }
        Gesture.TYPED -> apply(ConversationTranslationOffer.Event.Typed)
        Gesture.SENT -> apply(ConversationTranslationOffer.Event.Sent)
        Gesture.CLOSED -> apply(ConversationTranslationOffer.Event.Closed)
    }

    /** Le réglage de la conversation ou du compte a changé, ici ou ailleurs. */
    fun settingsChanged() = port.settings().let { settings ->
        apply(ConversationTranslationOffer.Event.SettingsChanged(settings.conversation, settings.account))
    }

    /** La bande vient de paraître, de se cacher ou de partir. */
    fun placeIs(onScreen: Boolean) {
        isBandOnScreen = onScreen
    }

    /** L'offre, puis sa confirmation, s'annoncent chacune une fois, même si la bande cède sa place entre-temps. */
    fun takesAnnouncement(): Boolean = isUnannounced.also { isUnannounced = false }

    private fun apply(event: ConversationTranslationOffer.Event) {
        val step = ConversationTranslationOffer.step(mutableOffer.value, event)
        if (step.state != mutableOffer.value) show(step.state)
        if (step.marksShown) port.remember()
        step.write?.let(::send)
    }

    private fun show(next: ConversationTranslationOffer) {
        mutableOffer.value = next
        isUnannounced = next != ConversationTranslationOffer.None
        deadline?.cancel()
        deadline = (next as? ConversationTranslationOffer.Confirmation)?.let { confirmation ->
            scope.launch {
                delay((confirmation.untilMillis - nowMillis()).coerceAtLeast(0))
                apply(ConversationTranslationOffer.Event.Tick(confirmation.untilMillis))
            }
        }
    }

    /** Un réglage qui n'a pas pu s'écrire rend la confirmation fausse : elle s'en va. */
    private fun send(choice: ConversationTranslationChoice) {
        scope.launch { if (!port.write(choice)) apply(ConversationTranslationOffer.Event.Closed) }
    }

    /** Une suite s'allonge quand l'historique arrive : c'est la même tant qu'un de ses messages est déjà compté. */
    private fun count(suite: List<String>) {
        val rank = suite.firstNotNullOfOrNull(suites::get) ?: ++suiteCount
        suite.forEach { suites[it] = rank }
    }

    private companion object {
        const val DOUBLE_TAP_GUARD_MILLIS = 400L
    }
}

/** La visite du fil, qui porte l'offre de tout traduire ; `null` hors d'une conversation. */
internal val LocalChatTranslationVisit = staticCompositionLocalOf<ChatTranslationVisit?> { null }
