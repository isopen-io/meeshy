package me.meeshy.app.conversations

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import me.meeshy.sdk.model.ApiConversation
import me.meeshy.sdk.model.ApiMessage
import me.meeshy.sdk.model.search.ListMessageHit
import me.meeshy.sdk.model.search.ListMessageSearch
import me.meeshy.sdk.model.search.ListMessageSearchState
import me.meeshy.sdk.search.ListMessageSearchSource
import me.meeshy.sdk.search.RemoteMessageSearch

/** Aucune source : la liste ne cherche pas dans les messages (tests, aperçus). */
internal object NoListMessageSearch : ListMessageSearchSource {
    override suspend fun local(query: String): List<ApiMessage> = emptyList()
    override suspend fun remote(query: String, conversationIds: List<String>): RemoteMessageSearch? = null
}

/**
 * La section « Messages » de la recherche de la liste des conversations (#14619) : débounce,
 * annulation à chaque frappe, l'appareil d'abord (index Room), puis le serveur, jamais
 * interrogé sur une conversation chiffrée de bout en bout. Les règles vivent dans
 * [ListMessageSearch] et [ListMessageSearchState] (`:core:model`) ; ce collaborateur n'en
 * porte que le « quand ».
 */
internal class ConversationListMessageSearcher(
    private val scope: CoroutineScope,
    private val source: ListMessageSearchSource,
    private val readerPrism: (conversationId: String) -> List<String>,
    private val conversations: () -> List<ApiConversation>,
    private val isConcealed: (conversationId: String) -> Boolean = { false },
    /**
     * Un code ouvre les chats protégés depuis ce même champ (#26785) : ses premières lettres, ou une faute de frappe, ne
     * partent pas au serveur. L'appareil répond seul, et [searchFurther] interroge le serveur.
     */
    private val holdsServer: () -> Boolean = { false },
    private val isCode: suspend (String) -> Boolean = { false },
) {
    private val _state = MutableStateFlow(ListMessageSearchState.Idle)
    val state: StateFlow<ListMessageSearchState> = _state.asStateFlow()

    private var job: Job? = null

    fun onQueryChanged(raw: String) {
        val query = ListMessageSearch.queryOf(raw)
        job?.cancel()
        if (query == null) {
            _state.value = ListMessageSearchState.Idle
            return
        }
        job = scope.launch {
            delay(ListMessageSearch.DEBOUNCE_MS)
            search(query)
        }
    }

    /** « Chercher plus loin » : le geste, et lui seul, interroge le serveur retenu. */
    fun searchFurther() {
        val query = _state.value.takeIf { it.isHeld }?.query ?: return
        job?.cancel()
        job = scope.launch { search(query, asksServer = true) }
    }

    /** Un verrou vient d'être posé : ce qui est déjà à l'écran n'attend pas la frappe suivante. */
    fun onLocksChanged() = _state.update { it.concealing(isConcealed) }

    private suspend fun search(query: String, asksServer: Boolean = false) {
        if (isCode(query)) {
            _state.value = ListMessageSearchState.Idle
            return
        }
        _state.update { it.started(query) }
        val local = visible(ListMessageSearch.hitsOf(source.local(query), readerPrism))
        if (holdsServer() && !asksServer) {
            _state.update { it.withLocal(query, visible(local), remotePending = false).held(query) }
            return
        }
        _state.update { it.withLocal(query, local, remotePending = true) }
        val targets = ListMessageSearch.remoteTargets(conversations().filterNot { isConcealed(it.id) })
        val remote = source.remote(query, targets)
        if (remote == null) {
            _state.update { it.withLocal(query, visible(local), remotePending = false).replaying(asksServer) }
            return
        }
        val served = visible(remote.served + ListMessageSearch.hitsOf(remote.messages, readerPrism))
        _state.update { it.withRemote(query, visible(local), served, remote.failed).replaying(asksServer && remote.failed) }
    }

    /** Une panne ne consomme pas « Chercher plus loin » : rien ne le rejouerait. */
    private fun ListMessageSearchState.replaying(offersAgain: Boolean): ListMessageSearchState =
        if (offersAgain) held(query) else this

    /** Une conversation verrouillée ne laisse rien paraître de ses messages, pas même dans la recherche. */
    private fun visible(hits: List<ListMessageHit>): List<ListMessageHit> = hits.filterNot { isConcealed(it.conversationId) }
}
