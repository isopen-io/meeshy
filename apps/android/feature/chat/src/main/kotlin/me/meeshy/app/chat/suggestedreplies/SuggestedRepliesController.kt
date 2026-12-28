package me.meeshy.app.chat.suggestedreplies

import dagger.Binds
import dagger.Module
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import dagger.multibindings.IntoSet
import javax.inject.Inject
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import me.meeshy.app.chat.ChatController
import me.meeshy.app.chat.ChatControllerHost
import me.meeshy.app.chat.ChatUiState
import me.meeshy.sdk.model.suggestedreplies.SuggestedRepliesCoordinator
import me.meeshy.sdk.model.suggestedreplies.SuggestedRepliesPlanInput
import me.meeshy.sdk.model.suggestedreplies.SuggestedRepliesRow
import me.meeshy.sdk.model.suggestedreplies.SuggestedReplyWitness
import me.meeshy.sdk.preferences.UserPreferencesManager
import me.meeshy.sdk.session.SessionRepository
import me.meeshy.sdk.suggestedreplies.SuggestedReplyEngine
import me.meeshy.ui.component.bubble.BubbleContent

/** Le lecteur tel que les réponses suggérées le lisent : sa langue de rang 1 (D1) et son pseudo (mentions). */
internal data class SuggestedRepliesReader(val language: String?, val username: String?)

/**
 * Les réponses suggérées du fil (#22909, #22923) : le fil SERVI ([SuggestedRepliesThread]) et ce que CE lecteur a vu,
 * ouvert ou déchiffré nourrissent la loi du déclenchement ; [SuggestedRepliesCoordinator] rédige par le moteur local et
 * révèle UNE liste par ancre. Tout vit en mémoire : rien n'est écrit, rien ne quitte l'appareil.
 *
 * Le réglage de la personne (`message.suggestedRepliesEnabled`, #22911) se lit en direct : coupé, la liste ouverte
 * disparaît à l'instant ; rallumé, elle revient à l'ancre suivante.
 *
 * Le flou révélé d'un message ordinaire n'a pas de rappel d'hôte : il n'entre donc jamais (fermé par défaut).
 */
class SuggestedRepliesController internal constructor(
    private val engine: SuggestedReplyEngine,
    private val reader: () -> SuggestedRepliesReader?,
    private val enabled: Flow<Boolean>,
    private val now: () -> Long,
) : ChatController {

    @Inject constructor(engine: SuggestedReplyEngine, session: SessionRepository, preferences: UserPreferencesManager) : this(
        engine = engine,
        reader = { session.currentUser.value?.let { SuggestedRepliesReader(it.systemLanguage, it.username) } },
        enabled = preferences.message.map { it.suggestedRepliesEnabled },
        now = { System.currentTimeMillis() },
    )

    private data class Witness(
        val visible: List<String> = emptyList(),
        val displayed: Set<String> = emptySet(),
        val revealedViewOnce: Set<String> = emptySet(),
    )

    private data class Composer(val empty: Boolean = true, val writable: Boolean = true)

    /** Ce que la loi lit de l'écran : la fenêtre servie et ce qui la qualifie, sans le reste de [ChatUiState]. */
    private data class Thread(
        val messages: List<BubbleContent>,
        val viewerViewOnce: Set<String>,
        val mayWrite: Boolean,
        val isEndToEnd: Boolean,
        val isGroup: Boolean,
        val members: Int,
    )

    private val witness = MutableStateFlow(Witness())
    private val composer = MutableStateFlow(Composer())
    private val onScreen = MutableStateFlow(false)
    private var coordinator: SuggestedRepliesCoordinator? = null
    private var watching: Job? = null

    /** La liste révélée sous le dernier message reçu, ou `null`. */
    val row: StateFlow<SuggestedRepliesRow?>
        get() = coordinator?.row ?: NO_ROW

    override fun attach(host: ChatControllerHost) {
        val coordinator = SuggestedRepliesCoordinator(scope = host.scope, now = now) { context, language -> engine.propose(context, language) }
        this.coordinator = coordinator
        watching = host.scope.launch {
            combine(
                host.uiState.map { threadOf(it) }.distinctUntilChanged(),
                witness,
                composer,
                onScreen,
                enabled.distinctUntilChanged(),
            ) { thread, seen, bar, shown, on ->
                if (shown) input(thread, seen, bar, on) to regimeOf(thread) else null
            }.collect { step ->
                if (step == null) coordinator.clear() else coordinator.submit(step.first, step.second)
            }
        }
    }

    override fun detach() {
        watching?.cancel()
        watching = null
        coordinator?.clear()
    }

    /** Les messages que le fil montre en ce moment ; un message montré une fois l'a été pour la visite. */
    fun noteDisplayed(messageIds: List<String>) {
        witness.update { it.copy(visible = messageIds, displayed = it.displayed + messageIds) }
    }

    /** Une vue unique révélée dans sa bulle. */
    fun noteViewOnceRevealed(messageId: String) {
        witness.update { it.copy(revealedViewOnce = it.revealedViewOnce + messageId) }
    }

    /** Une vue unique refermée, consommée ou quittée : elle sort du contexte, et la liste qu'elle a nourrie meurt. */
    fun noteViewOnceClosed(messageId: String) {
        witness.update { it.copy(revealedViewOnce = it.revealedViewOnce - messageId) }
    }

    /** Le composeur : la première frappe annule, et un composeur fermé ne reçoit rien. */
    fun noteComposer(empty: Boolean, writable: Boolean) {
        composer.value = Composer(empty, writable)
    }

    /** L'écran au premier plan ; le quitter annule la rédaction et oublie la liste. */
    fun noteOnScreen(shown: Boolean) {
        onScreen.value = shown
    }

    private fun input(thread: Thread, seen: Witness, bar: Composer, on: Boolean): SuggestedRepliesPlanInput {
        val viewer = reader()
        val items = SuggestedRepliesThread.items(thread.messages, viewer?.username)
        return SuggestedRepliesPlanInput(
            items = items,
            witness = SuggestedReplyWitness(
                displayed = seen.displayed,
                revealed = emptySet(),
                opened = seen.revealedViewOnce + thread.viewerViewOnce,
                decrypted = SuggestedRepliesThread.decrypted(thread.messages),
            ),
            now = now(),
            readerLanguage = viewer?.language,
            enabled = on,
            composerEmpty = bar.empty,
            anchorDisplayed = items.lastOrNull()?.id?.let { it in seen.visible } == true,
            readOnly = !thread.mayWrite || !bar.writable,
            isGroup = thread.isGroup,
            activeMembers = thread.members,
        )
    }

    private fun threadOf(state: ChatUiState) = Thread(
        messages = state.messages,
        viewerViewOnce = state.imageViewer?.viewOnceMessageIds.orEmpty(),
        mayWrite = state.viewerMayWrite,
        isEndToEnd = state.isEndToEnd,
        isGroup = state.isGroup,
        members = state.memberCount,
    )

    private fun regimeOf(thread: Thread): String = if (thread.isEndToEnd) REGIME_END_TO_END else REGIME_CLEAR

    private companion object {
        val NO_ROW: StateFlow<SuggestedRepliesRow?> = MutableStateFlow<SuggestedRepliesRow?>(null).asStateFlow()
        const val REGIME_END_TO_END = "e2ee"
        const val REGIME_CLEAR = "clear"
    }
}

@Module
@InstallIn(SingletonComponent::class)
abstract class SuggestedRepliesControllerModule {

    @Binds
    @IntoSet
    abstract fun controller(impl: SuggestedRepliesController): ChatController
}
