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
import me.meeshy.sdk.model.ObjectIdGuard
import me.meeshy.sdk.model.poll.PollCard
import me.meeshy.sdk.model.poll.PollComposition
import me.meeshy.sdk.model.poll.PollCreateOutcome
import me.meeshy.sdk.model.poll.PollDraft
import me.meeshy.sdk.model.poll.PollResults
import me.meeshy.sdk.model.poll.PollView
import me.meeshy.sdk.model.poll.PollVoteOutcome
import me.meeshy.sdk.poll.PollGateway

/**
 * LE SONDAGE DANS LE FIL (#21277) — ce que l'écran de conversation fait d'un sondage : l'onglet Sondage du panneau d'ajout n'existe que
 * hors bout en bout ([offered]), et son formulaire tient son brouillon ici ([composition]) pour survivre à une
 * rotation. L'envoi passe par [PollGateway.create] ; la bulle arrive ensuite par `message:new`, comme tout message.
 *
 * Sous la bulle, la carte lit [polls] (cache d'abord, décomptes en direct) ; une bulle qui apparaît relit son sondage une
 * fois par ouverture du fil ([appeared]), et un toucher vote tout de suite ([vote]) : le dépôt rend le choix d'avant au
 * refus, et [voteNotices] dit ce qui a manqué. « Voir les résultats » (carte ou menu d'appui long) ouvre la feuille des
 * résultats ([resultsFor]), qui suit le même cache et donc les décomptes en direct.
 */
class ChatPollController @Inject constructor(
    private val gateway: PollGateway,
) : ChatController {

    /** Tire l'identifiant client d'une feuille, UNE fois à son ouverture. */
    internal var newClientMessageId: () -> String = { ClientIdFormat.newCid() }

    internal var nowMillis: () -> Long = { System.currentTimeMillis() }

    private var host: ChatControllerHost? = null

    /** `messageId → résultats` connus, votes optimistes et décomptes poussés compris. */
    val polls: StateFlow<Map<String, PollResults>> get() = gateway.polls

    private val _missed = MutableStateFlow<Set<String>>(emptySet())

    /** Les messages dont la dernière relecture n'a rien servi : sans cache, leur carte dit « indisponible ». */
    val missed: StateFlow<Set<String>> = _missed.asStateFlow()

    private val _voteNotices = MutableStateFlow<Map<String, PollVoteOutcome>>(emptyMap())

    /** Ce que le dernier vote d'un message a manqué (clos, hors ligne, refusé) ; un nouveau geste l'efface. */
    val voteNotices: StateFlow<Map<String, PollVoteOutcome>> = _voteNotices.asStateFlow()

    private val _resultsFor = MutableStateFlow<String?>(null)

    /** Le message dont la feuille « Résultats du sondage » est ouverte, ou `null`. */
    val resultsFor: StateFlow<String?> = _resultsFor.asStateFlow()

    private val refreshed = mutableSetOf<String>()
    private val refreshing = mutableSetOf<String>()

    private val _offered = MutableStateFlow(false)

    /** La tuile « Sondage » est offerte : faux dans une conversation chiffrée de bout en bout. */
    val offered: StateFlow<Boolean> = _offered.asStateFlow()

    private val _composition = MutableStateFlow<PollComposition?>(null)

    /** Le brouillon en cours, ou `null` tant que l'onglet n'a pas été ouvert et une fois le sondage parti. */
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

    /** La carte d'un sondage entre à l'écran : son décompte se relit une fois par ouverture, une lecture manquée se retente. */
    fun appeared(messageId: String) {
        val host = host ?: return
        if (ObjectIdGuard.isLocalId(messageId)) return
        if (messageId in refreshed || !refreshing.add(messageId)) return
        host.scope.launch {
            val served = try {
                gateway.refresh(host.conversationId, messageId)
            } finally {
                refreshing.remove(messageId)
            }
            if (served) refreshed.add(messageId)
            _missed.update { if (served) it - messageId else it + messageId }
        }
    }

    /** « Voir les résultats » : ouvre la feuille sur ce que le cache sait, et relit le décompte derrière. */
    fun openResults(messageId: String) {
        val host = host ?: return
        if (ObjectIdGuard.isLocalId(messageId)) return
        _resultsFor.value = messageId
        host.scope.launch {
            val served = gateway.refresh(host.conversationId, messageId)
            if (served) refreshed.add(messageId)
            _missed.update { if (served) it - messageId else it + messageId }
        }
    }

    fun closeResults() {
        _resultsFor.value = null
    }

    /** Le toucher d'une option : le choix part aussitôt ; un sondage clos ou inconnu n'envoie rien. */
    fun vote(messageId: String, optionId: String) {
        val host = host ?: return
        val poll = gateway.polls.value[messageId] ?: return
        val now = nowMillis()
        val choice = PollCard.choiceOnTap(poll, optionId, now)
        if (choice == null) {
            if (!PollView.isOpen(poll, now)) _voteNotices.update { it + (messageId to PollVoteOutcome.CLOSED) }
            return
        }
        _voteNotices.update { it - messageId }
        host.scope.launch {
            val outcome = gateway.vote(host.conversationId, messageId, choice)
            if (outcome != PollVoteOutcome.DONE) _voteNotices.update { it + (messageId to outcome) }
        }
    }

    /** L'onglet « Sondage » s'ouvre : un brouillon vide, ou celui déjà commencé. */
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
