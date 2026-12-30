package me.meeshy.app.conversations

import app.cash.turbine.test
import com.google.common.truth.Truth.assertThat
import io.mockk.every
import io.mockk.mockk
import io.mockk.verify
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.flow
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.test.setMain
import me.meeshy.sdk.cache.CacheClock
import me.meeshy.sdk.lock.ConversationLockStore
import me.meeshy.sdk.lock.InMemoryConversationLockStore
import me.meeshy.sdk.model.ApiAuthor
import me.meeshy.sdk.model.ApiMessage
import me.meeshy.sdk.model.ApiPost
import me.meeshy.sdk.model.ConversationClosedSocketEvent
import me.meeshy.sdk.model.ConversationDeletedSocketEvent
import me.meeshy.sdk.model.ConversationUpdatedSocketEvent
import me.meeshy.sdk.model.MeeshyUser
import me.meeshy.sdk.model.search.SearchLoadState
import me.meeshy.sdk.model.search.SearchPane
import me.meeshy.sdk.model.search.SearchPaneFailure
import me.meeshy.sdk.model.search.SearchPaneKind
import me.meeshy.sdk.model.search.SearchQueryCache
import me.meeshy.sdk.net.api.UserSearchResult
import me.meeshy.sdk.search.GlobalSearchRepository
import me.meeshy.sdk.search.GlobalSearchResults
import me.meeshy.sdk.search.GlobalSearchSnapshot
import me.meeshy.sdk.search.InMemoryRecentSearchesStore
import me.meeshy.sdk.search.MessageSearchHit
import me.meeshy.sdk.session.SessionRepository
import me.meeshy.sdk.socket.MessageSocketManager
import me.meeshy.sdk.translation.AutomaticTranslationRule
import org.junit.After
import org.junit.Before
import org.junit.Rule
import org.junit.Test

@OptIn(ExperimentalCoroutinesApi::class)
class GlobalSearchViewModelTest {

    @get:Rule
    val automaticTranslation = AutomaticTranslationRule()

    private val dispatcher = StandardTestDispatcher()
    private val repository = mockk<GlobalSearchRepository>()

    private val conversationUpdated = MutableSharedFlow<ConversationUpdatedSocketEvent>()
    private val conversationDeleted = MutableSharedFlow<ConversationDeletedSocketEvent>()
    private val conversationClosed = MutableSharedFlow<ConversationClosedSocketEvent>()
    private val socket = mockk<MessageSocketManager> {
        every { this@mockk.conversationUpdated } returns this@GlobalSearchViewModelTest.conversationUpdated
        every { this@mockk.conversationDeleted } returns this@GlobalSearchViewModelTest.conversationDeleted
        every { this@mockk.conversationRestored } returns MutableSharedFlow()
        every { this@mockk.conversationClosed } returns this@GlobalSearchViewModelTest.conversationClosed
    }

    private val signedInUser = MutableStateFlow<MeeshyUser?>(null)
    private val session = mockk<SessionRepository> {
        every { this@mockk.currentUser } returns this@GlobalSearchViewModelTest.signedInUser
    }

    // Horloge controlable : le TTL du cache de requetes se teste sans dormir.
    private var clockNow = 0L
    private val clock = object : CacheClock {
        override fun nowMillis(): Long = clockNow
    }

    @Before
    fun setUp() {
        Dispatchers.setMain(dispatcher)
    }

    @After
    fun tearDown() {
        Dispatchers.resetMain()
    }

    private val recentSearches = InMemoryRecentSearchesStore()

    private fun stubSearch(results: GlobalSearchResults) {
        every { repository.search(any(), any(), any(), any()) } returns flowOf(GlobalSearchSnapshot.settled(results))
    }

    private fun stubSnapshots(vararg snapshots: GlobalSearchSnapshot) {
        every { repository.search(any(), any(), any(), any()) } returns flow { snapshots.forEach { emit(it) } }
    }

    private fun viewModel(locks: ConversationLockStore = InMemoryConversationLockStore()) =
        GlobalSearchViewModel(repository, recentSearches, socket, clock, session, locks)

    // Une frappe sous le seuil ne part JAMAIS en reseau : la recherche a 1
    // caractere renverrait la moitie de la base et l'UI clignoterait a chaque
    // lettre tapee.
    @Test
    fun `queries below the threshold never hit the network`() = runTest(dispatcher) {
        val vm = viewModel()
        vm.setQuery("a")
        advanceUntilIdle()
        verify(exactly = 0) { repository.search(any(), any(), any(), any()) }
        assertThat(vm.state.value.hasSearched).isFalse()
    }

    // Le debounce coalise les frappes : trois saisies rapides = UNE recherche,
    // celle du texte final.
    @Test
    fun `rapid keystrokes coalesce into a single search of the final text`() = runTest(dispatcher) {
        stubSearch(GlobalSearchResults())
        val vm = viewModel()
        vm.setQuery("bel")
        advanceTimeBy(100)
        vm.setQuery("belv")
        advanceTimeBy(100)
        vm.setQuery("belva")
        advanceUntilIdle()
        verify(exactly = 1) { repository.search("belva", any(), any(), any()) }
    }

    // Revenir sous le seuil apres une recherche VIDE les resultats : des restes
    // d'une requete precedente sous un champ quasi vide font croire a des
    // resultats pour la nouvelle saisie.
    @Test
    fun `shrinking the query below the threshold clears previous results`() = runTest(dispatcher) {
        stubSearch(GlobalSearchResults(
            users = listOf(UserSearchResult(id = "u1", username = "belva")),
        ))
        val vm = viewModel()
        vm.setQuery("belva")
        advanceUntilIdle()
        assertThat(vm.state.value.results.users).hasSize(1)

        vm.setQuery("b")
        advanceUntilIdle()
        assertThat(vm.state.value.results.users).isEmpty()
        assertThat(vm.state.value.hasSearched).isFalse()
    }

    // Le compte par onglet vient du MEME resultat : changer d'onglet ne re-fetche
    // pas, il ne fait que changer la vue.
    @Test
    fun `tab counts derive from the single shared result`() = runTest(dispatcher) {
        stubSearch(GlobalSearchResults(
            posts = listOf(post("c1"), post("c2")),
            users = listOf(UserSearchResult(id = "u1")),
        ))
        val vm = viewModel()
        vm.setQuery("meeshy")
        advanceUntilIdle()

        val state = vm.state.value
        assertThat(state.countFor(GlobalSearchTab.POSTS)).isEqualTo(2)
        assertThat(state.countFor(GlobalSearchTab.USERS)).isEqualTo(1)
        assertThat(state.countFor(GlobalSearchTab.MESSAGES)).isEqualTo(0)
        verify(exactly = 1) { repository.search(any(), any(), any(), any()) }

        vm.selectTab(GlobalSearchTab.USERS)
        verify(exactly = 1) { repository.search(any(), any(), any(), any()) }
    }

    // Seule une recherche COMMISE (debounce ecoule, requete partie) entre dans
    // l'historique — les frappes intermediaires n'y laissent aucune trace.
    @Test
    fun `only committed searches enter the recent history`() = runTest(dispatcher) {
        stubSearch(GlobalSearchResults())
        val vm = viewModel()
        vm.setQuery("bel")
        advanceTimeBy(100)
        vm.setQuery("belva")
        advanceUntilIdle()
        assertThat(vm.state.value.recentSearches).containsExactly("belva")

        vm.removeRecentSearch("belva")
        advanceUntilIdle()
        assertThat(vm.state.value.recentSearches).isEmpty()
    }

    // Cache-first : re-chercher un terme deja vu dans la fenetre TTL ressert le
    // resultat SANS repartir en reseau — parite iOS `messageQueryCache` (le
    // spinner ne reapparait pas, dimension 2 Performance).
    @Test
    fun `re-searching a cached query within the TTL skips the network`() = runTest(dispatcher) {
        stubSearch(GlobalSearchResults(
            users = listOf(UserSearchResult(id = "u1", username = "belva")),
        ))
        val vm = viewModel()
        vm.setQuery("belva")
        advanceUntilIdle()
        assertThat(vm.state.value.results.users).hasSize(1)

        vm.setQuery("b") // sous le seuil : vide, aucun reseau
        advanceUntilIdle()
        vm.setQuery("belva") // re-commise, mais TTL non ecoule
        advanceUntilIdle()

        verify(exactly = 1) { repository.search("belva", any(), any(), any()) }
        assertThat(vm.state.value.results.users).hasSize(1)
        assertThat(vm.state.value.hasSearched).isTrue()
        assertThat(vm.state.value.isSearching).isFalse()
    }

    // Une entree du cache expire au TTL : la MEME requete repart alors en reseau.
    @Test
    fun `a query re-searched after the TTL expires hits the network again`() = runTest(dispatcher) {
        stubSearch(GlobalSearchResults(
            users = listOf(UserSearchResult(id = "u1", username = "belva")),
        ))
        val vm = viewModel()
        clockNow = 0L
        vm.setQuery("belva")
        advanceUntilIdle()

        vm.setQuery("b")
        advanceUntilIdle()
        clockNow = SearchQueryCache.DEFAULT_TTL_MILLIS // pile au TTL : perime
        vm.setQuery("belva")
        advanceUntilIdle()

        verify(exactly = 2) { repository.search("belva", any(), any(), any()) }
    }

    // invalidateSearchCache vide le cache : la prochaine recherche identique
    // repart en reseau (le chemin qu'empruntent les evenements socket).
    @Test
    fun `invalidateSearchCache forces the next identical query back to the network`() = runTest(dispatcher) {
        stubSearch(GlobalSearchResults())
        val vm = viewModel()
        vm.setQuery("belva")
        advanceUntilIdle()

        vm.setQuery("b")
        advanceUntilIdle()
        vm.invalidateSearchCache()
        vm.setQuery("belva")
        advanceUntilIdle()

        verify(exactly = 2) { repository.search("belva", any(), any(), any()) }
    }

    // Un `conversation:updated` recu par socket invalide le cache : les resultats
    // gardes pourraient etre perimes (parite iOS `setupSocketInvalidation`).
    @Test
    fun `a conversation-updated socket event invalidates the query cache`() = runTest(dispatcher) {
        stubSearch(GlobalSearchResults())
        val vm = viewModel()
        vm.setQuery("belva")
        advanceUntilIdle()

        conversationUpdated.emit(ConversationUpdatedSocketEvent(conversationId = "c1"))
        advanceUntilIdle()

        vm.setQuery("b")
        advanceUntilIdle()
        vm.setQuery("belva")
        advanceUntilIdle()

        verify(exactly = 2) { repository.search("belva", any(), any(), any()) }
    }

    // Les resultats affiches portent la requete qui les a PRODUITS — pas la
    // saisie en cours. Une recherche reussie ancre `resultsQuery` sur son terme
    // (parite iOS `resultsQuery`, alimentee juste apres l'affectation des
    // resultats). C'est cette requete, et non `query`, contre laquelle une ligne
    // de resultat surligne son texte.
    @Test
    fun `a successful search anchors the results query on its term`() = runTest(dispatcher) {
        stubSearch(GlobalSearchResults(
            users = listOf(UserSearchResult(id = "u1", username = "belva")),
        ))
        val vm = viewModel()
        vm.setQuery("belva")
        advanceUntilIdle()
        assertThat(vm.state.value.resultsQuery).isEqualTo("belva")
    }

    // Le cache-hit ressert un resultat ET la requete qui l'a produit : sans quoi
    // une ligne resservie depuis le cache surlignerait contre une requete vide.
    @Test
    fun `a cached hit reports the cached term as the results query`() = runTest(dispatcher) {
        stubSearch(GlobalSearchResults(
            users = listOf(UserSearchResult(id = "u1", username = "belva")),
        ))
        val vm = viewModel()
        vm.setQuery("belva")
        advanceUntilIdle()

        vm.setQuery("b") // sous le seuil : vide
        advanceUntilIdle()
        assertThat(vm.state.value.resultsQuery).isEmpty()

        vm.setQuery("belva") // cache-hit, TTL non ecoule
        advanceUntilIdle()
        verify(exactly = 1) { repository.search("belva", any(), any(), any()) }
        assertThat(vm.state.value.resultsQuery).isEqualTo("belva")
    }

    // Revenir sous le seuil remet `resultsQuery` a vide en meme temps que les
    // resultats (parite iOS `clearResults`) : plus rien n'est affiche, donc plus
    // rien a surligner.
    @Test
    fun `shrinking below the threshold resets the results query`() = runTest(dispatcher) {
        stubSearch(GlobalSearchResults(
            users = listOf(UserSearchResult(id = "u1", username = "belva")),
        ))
        val vm = viewModel()
        vm.setQuery("belva")
        advanceUntilIdle()
        assertThat(vm.state.value.resultsQuery).isEqualTo("belva")

        vm.setQuery("b")
        advanceUntilIdle()
        assertThat(vm.state.value.resultsQuery).isEmpty()
    }

    // Le coeur du correctif : pendant que l'utilisateur tape une NOUVELLE requete,
    // les anciens resultats restent affiches et `resultsQuery` reste sur l'ancien
    // terme jusqu'a ce que la nouvelle recherche aboutisse — la saisie vive
    // (`query`) a deja change. Surligner contre `query` produirait un surlignage
    // decale (contre un terme qui n'a pas produit ces lignes).
    @Test
    fun `the results query stays on the shown results while a newer query is being typed`() = runTest(dispatcher) {
        stubSearch(GlobalSearchResults(
            users = listOf(UserSearchResult(id = "u1", username = "belva")),
        ))
        val vm = viewModel()
        vm.setQuery("belva")
        advanceUntilIdle()
        assertThat(vm.state.value.resultsQuery).isEqualTo("belva")

        vm.setQuery("belva rocks")
        advanceTimeBy(100) // debounce (300 ms) non ecoule : pas de nouvelle recherche

        assertThat(vm.state.value.query).isEqualTo("belva rocks")
        assertThat(vm.state.value.resultsQuery).isEqualTo("belva")
        assertThat(vm.state.value.results.users).hasSize(1)
    }

    // Un `conversation:deleted` recu par socket invalide aussi le cache.
    @Test
    fun `a conversation-deleted socket event invalidates the query cache`() = runTest(dispatcher) {
        stubSearch(GlobalSearchResults())
        val vm = viewModel()
        vm.setQuery("belva")
        advanceUntilIdle()

        conversationDeleted.emit(ConversationDeletedSocketEvent(conversationId = "c1"))
        advanceUntilIdle()

        vm.setQuery("b")
        advanceUntilIdle()
        vm.setQuery("belva")
        advanceUntilIdle()

        verify(exactly = 2) { repository.search("belva", any(), any(), any()) }
    }

    // #11615 — l'interlocuteur d'un direct s'elit contre le LECTEUR : la recherche
    // le lit de la session, sinon une ligne de resultat ne pourrait pas nommer l'autre.
    @Test
    fun `the signed-in reader is exposed so a direct hit can be named after its peer`() = runTest(dispatcher) {
        val vm = viewModel()
        advanceUntilIdle()
        assertThat(vm.state.value.currentUserId).isNull()

        signedInUser.value = MeeshyUser(id = "me", username = "me")
        advanceUntilIdle()

        assertThat(vm.state.value.currentUserId).isEqualTo("me")
    }

    private fun post(id: String) = ApiPost(id = id, type = "POST", author = ApiAuthor(id = "author-$id"))

    private fun postPane(vararg ids: String, failed: Boolean = false) = SearchPane(
        items = ids.map(::post),
        failure = SearchPaneFailure.Unreachable.takeIf { failed },
    )

    // Local d'abord : le premier instantane s'affiche pendant que le reseau repond encore,
    // sans spinner qui le remplace (etat cachedStale).
    @Test
    fun `local results show at once and the network is revalidated discreetly`() = runTest(dispatcher) {
        val gate = CompletableDeferred<Unit>()
        every { repository.search(any(), any(), any(), any()) } returns flow {
            emit(GlobalSearchSnapshot(posts = postPane("local"), remoteSettled = false))
            gate.await()
            emit(GlobalSearchSnapshot(posts = postPane("net", "local")))
        }
        val vm = viewModel()
        vm.setQuery("belva")
        advanceUntilIdle()

        assertThat(vm.state.value.postHits.map { it.postId }).containsExactly("local")
        assertThat(vm.state.value.loadState).isEqualTo(SearchLoadState.CACHED_STALE)
        assertThat(vm.state.value.isSearching).isFalse()

        gate.complete(Unit)
        advanceUntilIdle()
        assertThat(vm.state.value.postHits.map { it.postId }).containsExactly("net", "local").inOrder()
        assertThat(vm.state.value.loadState).isEqualTo(SearchLoadState.LOADED)
    }

    // Froid et sans resultat local : seul cas ou le spinner est permis.
    @Test
    fun `a cold search with nothing local is loading until the network answers`() = runTest(dispatcher) {
        val gate = CompletableDeferred<Unit>()
        every { repository.search(any(), any(), any(), any()) } returns flow {
            emit(GlobalSearchSnapshot(remoteSettled = false))
            gate.await()
            emit(GlobalSearchSnapshot())
        }
        val vm = viewModel()
        vm.setQuery("belva")
        advanceUntilIdle()
        assertThat(vm.state.value.loadState).isEqualTo(SearchLoadState.LOADING)
        assertThat(vm.state.value.isCurrentTabEmpty).isFalse()

        gate.complete(Unit)
        advanceUntilIdle()
        assertThat(vm.state.value.loadState).isEqualTo(SearchLoadState.LOADED)
        assertThat(vm.state.value.isCurrentTabEmpty).isTrue()
    }

    @Test
    fun `offline the local answer is final and is not an error`() = runTest(dispatcher) {
        stubSnapshots(GlobalSearchSnapshot(posts = postPane("local"), offline = true))
        val vm = viewModel()
        vm.setQuery("belva")
        advanceUntilIdle()

        assertThat(vm.state.value.loadState).isEqualTo(SearchLoadState.OFFLINE)
        assertThat(vm.state.value.postHits).hasSize(1)
        assertThat(vm.state.value.failure).isNull()
    }

    // Un volet en panne n'est JAMAIS « aucun resultat ».
    @Test
    fun `a failed pane with nothing to show is an error and never an empty result`() = runTest(dispatcher) {
        stubSnapshots(GlobalSearchSnapshot(posts = postPane(failed = true)))
        val vm = viewModel()
        vm.setQuery("belva")
        advanceUntilIdle()

        val state = vm.state.value
        assertThat(state.loadState).isEqualTo(SearchLoadState.ERROR)
        assertThat(state.failure).isEqualTo(SearchPaneKind.POSTS)
        assertThat(state.isCurrentTabEmpty).isFalse()
        assertThat(state.isFailed(GlobalSearchTab.POSTS)).isTrue()
    }

    @Test
    fun `a failed pane next to served results keeps the list and names the failure`() = runTest(dispatcher) {
        stubSnapshots(
            GlobalSearchSnapshot(
                posts = postPane("c1"),
                users = SearchPane(failure = SearchPaneFailure.Unreachable),
            ),
        )
        val vm = viewModel()
        vm.setQuery("belva")
        advanceUntilIdle()

        assertThat(vm.state.value.loadState).isEqualTo(SearchLoadState.LOADED)
        assertThat(vm.state.value.failure).isEqualTo(SearchPaneKind.PEOPLE)
        assertThat(vm.state.value.postHits).hasSize(1)
    }

    // On ne memorise pas le vide d'une panne : la requete identique repart en reseau.
    @Test
    fun `a failed search is never served from the cache`() = runTest(dispatcher) {
        stubSnapshots(GlobalSearchSnapshot(posts = postPane(failed = true)))
        val vm = viewModel()
        vm.setQuery("belva")
        advanceUntilIdle()
        vm.setQuery("b")
        advanceUntilIdle()
        vm.setQuery("belva")
        advanceUntilIdle()

        verify(exactly = 2) { repository.search("belva", any(), any(), any()) }
    }

    @Test
    fun `retryLastSearch replays the last launched query at once`() = runTest(dispatcher) {
        stubSnapshots(GlobalSearchSnapshot(posts = postPane(failed = true)))
        val vm = viewModel()
        vm.setQuery("belva")
        advanceUntilIdle()

        stubSearch(GlobalSearchResults(posts = listOf(post("c1"))))
        vm.retryLastSearch()
        advanceUntilIdle()

        verify(exactly = 2) { repository.search("belva", any(), any(), any()) }
        assertThat(vm.state.value.loadState).isEqualTo(SearchLoadState.LOADED)
        assertThat(vm.state.value.postHits).hasSize(1)
    }

    @Test
    fun `retryLastSearch before any search does nothing`() = runTest(dispatcher) {
        val vm = viewModel()
        vm.retryLastSearch()
        advanceUntilIdle()

        verify(exactly = 0) { repository.search(any(), any(), any(), any()) }
    }

    @Test
    fun `a conversation-closed socket event invalidates the query cache`() = runTest(dispatcher) {
        stubSearch(GlobalSearchResults())
        val vm = viewModel()
        vm.setQuery("belva")
        advanceUntilIdle()

        conversationClosed.emit(ConversationClosedSocketEvent(conversationId = "c1", closedBy = "u1"))
        advanceUntilIdle()
        vm.setQuery("b")
        advanceUntilIdle()
        vm.setQuery("belva")
        advanceUntilIdle()

        verify(exactly = 2) { repository.search("belva", any(), any(), any()) }
    }

    // La frappe suivante annule la recherche en vol : ses resultats tardifs ne reviennent pas.
    @Test
    fun `a newer query cancels the search still in flight`() = runTest(dispatcher) {
        val gate = CompletableDeferred<Unit>()
        every { repository.search("slow", any(), any(), any()) } returns flow {
            gate.await()
            emit(GlobalSearchSnapshot(posts = postPane("stale")))
        }
        every { repository.search("fast", any(), any(), any()) } returns
            flowOf(GlobalSearchSnapshot(posts = postPane("fresh")))
        val vm = viewModel()
        vm.setQuery("slow")
        advanceTimeBy(DEBOUNCE_PLUS)
        vm.setQuery("fast")
        advanceUntilIdle()
        gate.complete(Unit)
        advanceUntilIdle()

        assertThat(vm.state.value.postHits.map { it.postId }).containsExactly("fresh")
        assertThat(vm.state.value.resultsQuery).isEqualTo("fast")
    }

    private companion object {
        const val DEBOUNCE_PLUS = 350L
    }

    @Test
    fun `selecting a tab emits one light haptic`() = runTest(dispatcher) {
        val vm = viewModel()
        vm.effects.test {
            vm.selectTab(GlobalSearchTab.USERS)
            assertThat(awaitItem()).isEqualTo(GlobalSearchEffect.Haptic)
            cancelAndIgnoreRemainingEvents()
        }
    }

    @Test
    fun `relaunching a recent search emits a haptic and runs the query`() = runTest(dispatcher) {
        stubSearch(GlobalSearchResults())
        val vm = viewModel()
        vm.effects.test {
            vm.relaunchRecentSearch("belva")
            assertThat(awaitItem()).isEqualTo(GlobalSearchEffect.Haptic)
            cancelAndIgnoreRemainingEvents()
        }
        assertThat(vm.state.value.query).isEqualTo("belva")
    }

    @Test
    fun `tapping a user emits a haptic then asks for the profile sheet`() = runTest(dispatcher) {
        val vm = viewModel()
        vm.effects.test {
            vm.onUserTapped("u1")
            assertThat(awaitItem()).isEqualTo(GlobalSearchEffect.Haptic)
            assertThat(awaitItem()).isEqualTo(GlobalSearchEffect.OpenUserProfile("u1"))
            cancelAndIgnoreRemainingEvents()
        }
    }

    @Test
    fun `tapping a result emits a haptic`() = runTest(dispatcher) {
        val vm = viewModel()
        vm.effects.test {
            vm.onResultTapped()
            assertThat(awaitItem()).isEqualTo(GlobalSearchEffect.Haptic)
            cancelAndIgnoreRemainingEvents()
        }
    }

    @Test
    fun `retry emits a haptic`() = runTest(dispatcher) {
        stubSearch(GlobalSearchResults())
        val vm = viewModel()
        vm.setQuery("belva")
        advanceUntilIdle()
        vm.effects.test {
            vm.retryLastSearch()
            assertThat(awaitItem()).isEqualTo(GlobalSearchEffect.Haptic)
            cancelAndIgnoreRemainingEvents()
        }
    }

    @Test
    fun `the reader prism follows the signed-in user language first`() = runTest(dispatcher) {
        signedInUser.value = MeeshyUser(id = "me", username = "me", systemLanguage = "pt")
        val vm = viewModel()
        advanceUntilIdle()
        assertThat(vm.state.value.readerPrism.first()).isEqualTo("pt")
    }

    @Test
    fun `the posts tab shows only what can open, served in the reader language`() = runTest(dispatcher) {
        signedInUser.value = MeeshyUser(id = "me", username = "me", systemLanguage = "fr")
        val translated = ApiPost(
            id = "p1",
            type = "REEL",
            content = "Hello",
            originalLanguage = "en",
            author = ApiAuthor(id = "a1", displayName = "Ada"),
            translations = mapOf("fr" to me.meeshy.sdk.model.ApiPostTranslationEntry(text = "Bonjour")),
        )
        val status = ApiPost(id = "s1", type = "STATUS", author = ApiAuthor(id = "a2"))
        stubSearch(GlobalSearchResults(posts = listOf(translated, status)))
        val vm = viewModel()
        advanceUntilIdle()
        vm.setQuery("bonjour")
        advanceUntilIdle()

        val hits = vm.state.value.postHits
        assertThat(hits.map { it.postId }).containsExactly("p1")
        assertThat(hits.single().text).isEqualTo("Bonjour")
        assertThat(vm.state.value.countFor(GlobalSearchTab.POSTS)).isEqualTo(1)
    }

    // Chats proteges (#26785, #26798)

    private fun codedLocks(code: String) = InMemoryConversationLockStore().apply {
        setMasterPin("123456")
        setLock("coded", "1111")
        check(setProtectedCode(code))
    }

    @Test
    fun `the code of the protected chats, typed here by mistake, searches nothing and is not retained`() = runTest(dispatcher) {
        stubSearch(GlobalSearchResults())
        val vm = viewModel(codedLocks("sésame"))

        vm.setQuery("Sésame ")
        advanceUntilIdle()

        verify(exactly = 0) { repository.search(any(), any(), any(), any()) }
        assertThat(recentSearches.searches.value).isEmpty()
        assertThat(vm.state.value.hasSearched).isFalse()
        vm.retryLastSearch()
        advanceUntilIdle()
        verify(exactly = 0) { repository.search(any(), any(), any(), any()) }
    }

    @Test
    fun `the beginning of the code, retained while it was being typed, does not stay either`() = runTest(dispatcher) {
        stubSearch(GlobalSearchResults(messages = listOf(messageHit("m1", "free"))))
        val vm = viewModel(codedLocks("sésame"))
        vm.setQuery("belva")
        advanceUntilIdle()
        vm.setQuery("")
        vm.setQuery("sésa")
        advanceUntilIdle()
        assertThat(recentSearches.searches.value).containsExactly("sésa", "belva")

        vm.setQuery("sésame")
        advanceUntilIdle()

        assertThat(recentSearches.searches.value).containsExactly("belva")
        assertThat(vm.state.value.results.messages).isEmpty()
        assertThat(vm.state.value.recentSearches).containsExactly("belva")
    }

    @Test
    fun `a code already among the recent searches leaves them when the screen opens`() = runTest(dispatcher) {
        recentSearches.record("sésame")
        recentSearches.record("belva")

        val vm = viewModel(codedLocks("sésame"))
        advanceUntilIdle()

        assertThat(recentSearches.searches.value).containsExactly("belva")
        assertThat(vm.state.value.recentSearches).containsExactly("belva")
    }

    @Test
    fun `a chat locked while its messages are on screen takes them away, and the cache does not bring them back`() = runTest(dispatcher) {
        stubSearch(GlobalSearchResults(messages = listOf(messageHit("m1", "c1"), messageHit("m2", "free"))))
        val locks = InMemoryConversationLockStore().apply { setMasterPin("123456") }
        val vm = viewModel(locks)
        vm.setQuery("belva")
        advanceUntilIdle()
        assertThat(vm.state.value.results.messages.map { it.message.id }).containsExactly("m1", "m2").inOrder()

        locks.setLock("c1", "1111")
        advanceUntilIdle()
        assertThat(vm.state.value.results.messages.map { it.message.id }).containsExactly("m2")

        vm.setQuery("belva ")
        advanceUntilIdle()
        assertThat(vm.state.value.results.messages.map { it.message.id }).containsExactly("m2")
    }

    private fun messageHit(id: String, conversationId: String) = MessageSearchHit(
        message = ApiMessage(id = id, conversationId = conversationId, content = "belva"),
        conversationTitle = "Famille",
    )
}
