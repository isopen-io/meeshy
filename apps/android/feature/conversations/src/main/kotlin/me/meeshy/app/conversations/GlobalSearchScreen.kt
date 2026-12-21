package me.meeshy.app.conversations

import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.systemBarsPadding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import me.meeshy.feature.conversations.R
import me.meeshy.sdk.model.search.PostSearchDestination
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.component.chrome.MeeshyBackground
import me.meeshy.ui.haptics.rememberMeeshyHaptics
import me.meeshy.ui.motion.meeshyContentTransform
import me.meeshy.ui.motion.meeshyEnter
import me.meeshy.ui.motion.meeshyExit
import me.meeshy.ui.theme.MeeshyMotion
import me.meeshy.ui.theme.MeeshySpacing

/**
 * Recherche globale plein ecran — parite iOS `GlobalSearchView` : pilule de recherche
 * autofocus avec effacement, trois onglets (Messages / Posts / Utilisateurs, #14620) avec
 * compteurs, une seule requete pour les trois volets, etats hors ligne / erreur / panne
 * partielle, et fiche utilisateur en feuille.
 *
 * [userSheet] est la couture de la fiche profil en feuille (fournie par `:app`, jamais une
 * autre feature) ; sans elle, toucher un utilisateur retombe sur [onOpenUser].
 */
@Composable
fun GlobalSearchScreen(
    onBack: () -> Unit,
    onOpenConversation: (String) -> Unit,
    onOpenUser: (String) -> Unit,
    userSheet: (@Composable (userId: String, onDismiss: () -> Unit) -> Unit)? = null,
    viewModel: GlobalSearchViewModel = hiltViewModel(),
    onOpenMessage: (conversationId: String, messageId: String) -> Unit = { conversationId, _ -> onOpenConversation(conversationId) },
    onOpenPost: (PostSearchDestination) -> Unit = {},
) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    val focusRequester = remember { FocusRequester() }
    val focusManager = LocalFocusManager.current
    val haptics = rememberMeeshyHaptics()
    var sheetUserId by remember { mutableStateOf<String?>(null) }

    // #14671 — revenue d'un résultat, la recherche montre ses résultats, sans relever le clavier.
    LaunchedEffect(Unit) { if (state.query.isBlank()) focusRequester.requestFocus() }
    LaunchedEffect(viewModel, userSheet) {
        viewModel.effects.collect { effect ->
            when (effect) {
                GlobalSearchEffect.Haptic -> haptics.light()
                is GlobalSearchEffect.OpenUserProfile ->
                    if (userSheet != null) sheetUserId = effect.userId else onOpenUser(effect.userId)
            }
        }
    }

    MeeshyBackground {
        // Cet ecran n'a pas de Scaffold : il pose lui-meme son inset depuis que le
        // Scaffold racine ne reserve plus les barres systeme (MeeshyApp.kt). Le fond
        // reste plein ecran, seul le contenu est retreci.
        Column(modifier = Modifier.fillMaxSize().systemBarsPadding()) {
            SearchHeader(
                query = state.query,
                onQueryChange = viewModel::setQuery,
                onBack = onBack,
                focusRequester = focusRequester,
            )
            SearchTabRow(
                current = state.selectedTab,
                countFor = state::countFor,
                onSelect = viewModel::selectTab,
            )
            val reduce = LocalReduceMotion.current
            AnimatedContent(
                targetState = state.screenContent(),
                modifier = Modifier.fillMaxSize(),
                transitionSpec = {
                    meeshyContentTransform(reduce, fadeIn(MeeshyMotion.springDefault()) togetherWith fadeOut(MeeshyMotion.springFast()))
                },
                label = "global-search-content",
            ) { content ->
                when (content) {
                    GlobalSearchContent.SEARCHING -> SearchStatus(
                        label = stringResource(R.string.global_search_searching),
                        showSpinner = true,
                    )
                    GlobalSearchContent.RECENTS -> RecentSearchesSection(
                        recents = state.recentSearches,
                        onSelect = viewModel::relaunchRecentSearch,
                        onRemove = viewModel::removeRecentSearch,
                        onClear = viewModel::clearRecentSearches,
                    )
                    GlobalSearchContent.INITIAL -> SearchStatus(
                        label = stringResource(R.string.global_search_empty_subtitle),
                    )
                    GlobalSearchContent.OFFLINE -> SearchOfflineState(onRetry = viewModel::retryLastSearch)
                    GlobalSearchContent.ERROR -> SearchFailureState(onRetry = viewModel::retryLastSearch)
                    GlobalSearchContent.NO_RESULTS -> SearchStatus(
                        label = stringResource(R.string.global_search_no_results),
                    )
                    GlobalSearchContent.RESULTS -> Column {
                        if (state.showsPartialBanner) SearchStateBanner(state = state, onRetry = viewModel::retryLastSearch)
                        // La pastille de revalidation est en SURIMPRESSION : elle ne pousse ni ne remplace une ligne.
                        Box(modifier = Modifier.fillMaxSize()) {
                            SearchResults(
                                state = state,
                                onOpenConversation = { id ->
                                    viewModel.onResultTapped()
                                    focusManager.clearFocus()
                                    onOpenConversation(id)
                                },
                                onOpenMessage = { conversationId, messageId ->
                                    viewModel.onResultTapped()
                                    focusManager.clearFocus()
                                    onOpenMessage(conversationId, messageId)
                                },
                                onOpenPost = { destination ->
                                    viewModel.onResultTapped()
                                    focusManager.clearFocus()
                                    onOpenPost(destination)
                                },
                                onUserTapped = viewModel::onUserTapped,
                            )
                            androidx.compose.animation.AnimatedVisibility(
                                visible = state.isRevalidating,
                                modifier = Modifier.align(Alignment.TopCenter),
                                enter = meeshyEnter(reduce, fadeIn(MeeshyMotion.springDefault()) + slideInVertically(MeeshyMotion.springDefault())),
                                exit = meeshyExit(reduce, fadeOut(MeeshyMotion.springFast())),
                            ) {
                                SearchRevalidationPill()
                            }
                        }
                    }
                }
            }
        }
    }

    val openedUser = sheetUserId
    if (userSheet != null && openedUser != null) {
        userSheet(openedUser) { sheetUserId = null }
    }
}

private val ResultsPadding = PaddingValues(
    start = MeeshySpacing.lg,
    end = MeeshySpacing.lg,
    top = MeeshySpacing.sm,
    bottom = 120.dp,
)

@Composable
private fun SearchResults(
    state: GlobalSearchUiState,
    onOpenConversation: (String) -> Unit,
    onOpenMessage: (conversationId: String, messageId: String) -> Unit,
    onOpenPost: (PostSearchDestination) -> Unit,
    onUserTapped: (String) -> Unit,
) {
    LazyColumn(
        modifier = Modifier.fillMaxSize(),
        contentPadding = ResultsPadding,
        verticalArrangement = Arrangement.spacedBy(MeeshySpacing.sm),
    ) {
        when (state.selectedTab) {
            GlobalSearchTab.MESSAGES -> items(
                state.results.messages,
                key = { it.message.id },
                contentType = { "message" },
            ) { hit ->
                MessageHitRow(
                    hit = hit,
                    identity = hit.identity(state.currentUserId),
                    resultsQuery = state.resultsQuery,
                    onClick = { onOpenMessage(hit.message.conversationId, hit.message.id) },
                )
            }
            GlobalSearchTab.POSTS -> items(
                state.postHits,
                key = { it.postId },
                contentType = { "post" },
            ) { hit ->
                PostHitRow(hit = hit, resultsQuery = state.resultsQuery, onClick = { onOpenPost(hit.destination) })
            }
            GlobalSearchTab.USERS -> items(
                state.results.users,
                key = { it.id },
                contentType = { "user" },
            ) { user ->
                UserHitRow(user = user, onClick = { onUserTapped(user.id) })
            }
        }
    }
}
