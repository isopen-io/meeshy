package me.meeshy.app.contacts

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.spring
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Search
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import me.meeshy.feature.contacts.R
import me.meeshy.sdk.net.api.UserSearchResult
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.component.ConnectionFeedbackHost
import me.meeshy.ui.component.people.ConnectControl
import me.meeshy.ui.component.people.PeopleListSkeleton
import me.meeshy.ui.component.people.PersonAvatar
import me.meeshy.ui.component.people.PeopleSearchField
import me.meeshy.ui.component.people.ScrollOffsetReporter
import me.meeshy.ui.component.rememberPresence
import me.meeshy.ui.haptics.rememberMeeshyHaptics
import me.meeshy.ui.theme.MeeshyFontSize
import me.meeshy.ui.theme.MeeshyPalette
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.theme.MeeshyTheme

/**
 * L'onglet Découvrir (iOS `DiscoverTab`) : cartes d'invitation e-mail puis SMS, recherche d'utilisateurs
 * Meeshy et suggestions cache-first. Les connexions passent par le coordinateur partagé via
 * [DiscoverViewModel] ; [isActive] / [onCollapseProgressChange] rapportent le repli d'en-tête du hub.
 */
@Composable
fun DiscoverTab(
    onOpenProfile: (String) -> Unit = {},
    isActive: Boolean = true,
    onCollapseProgressChange: (Float) -> Unit = {},
    viewModel: DiscoverViewModel = hiltViewModel(),
) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    val haptics = rememberMeeshyHaptics()
    val context = LocalContext.current

    LaunchedEffect(state.isSearchActive) { if (!state.isSearchActive) viewModel.loadSuggestions() }
    LaunchedEffect(viewModel, haptics) {
        viewModel.effects.collect { effect ->
            when (effect) {
                DiscoverEffect.Success -> haptics.success()
                DiscoverEffect.Failure -> haptics.error()
            }
        }
    }

    Box(modifier = Modifier.fillMaxSize()) {
        DiscoverContent(
            state = state,
            isActive = isActive,
            onCollapseProgressChange = onCollapseProgressChange,
            onQueryChanged = viewModel::onQueryChanged,
            onEmailChanged = viewModel::onEmailTextChanged,
            onSendEmail = viewModel::sendEmailInvitation,
            onPhoneChanged = viewModel::onPhoneTextChanged,
            onSendSms = {
                if (state.canSendSms && !sendSmsInvite(context, state.phoneText, state.smsInviteLink)) {
                    viewModel.onSmsUnavailable()
                }
            },
            onRefresh = viewModel::refresh,
            onRetry = viewModel::retry,
            onAdd = viewModel::connect,
            onAccept = viewModel::acceptReceived,
            onDecline = viewModel::decline,
            onCancel = viewModel::cancel,
            onOpenProfile = onOpenProfile,
        )
        ConnectionFeedbackHost(feedback = viewModel.connectionFeedback)
    }
}

/** La projection pure de l'écran : ordre carte e-mail, carte SMS, recherche, puis résultats ou état vide. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun DiscoverContent(
    state: DiscoverUiState,
    isActive: Boolean,
    onCollapseProgressChange: (Float) -> Unit,
    onQueryChanged: (String) -> Unit,
    onEmailChanged: (String) -> Unit,
    onSendEmail: () -> Unit,
    onPhoneChanged: (String) -> Unit,
    onSendSms: () -> Unit,
    onRefresh: () -> Unit,
    onRetry: () -> Unit,
    onAdd: (String) -> Unit,
    onAccept: (String) -> Unit,
    onDecline: (String) -> Unit,
    onCancel: (String) -> Unit,
    onOpenProfile: (String) -> Unit,
) {
    val listState: LazyListState = rememberLazyListState()
    ScrollOffsetReporter(state = listState, active = isActive, onProgress = onCollapseProgressChange)

    PullToRefreshBox(
        isRefreshing = state.isRefreshing,
        onRefresh = onRefresh,
        modifier = Modifier.fillMaxSize(),
    ) {
        LazyColumn(
            state = listState,
            modifier = Modifier.fillMaxSize(),
            contentPadding = PaddingValues(top = MeeshySpacing.sm, bottom = MeeshySpacing.xxxl),
            verticalArrangement = Arrangement.spacedBy(MeeshySpacing.md),
        ) {
            item(key = "invite-email", contentType = "invite") {
                EmailInviteCard(state.emailText, state.ownEmail, state.isSendingInvite, onEmailChanged, onSendEmail)
            }
            item(key = "invite-sms", contentType = "invite") {
                SmsInviteCard(state.phoneText, onPhoneChanged, onSendSms)
            }
            item(key = "search", contentType = "search") {
                PeopleSearchField(
                    query = state.query,
                    onQueryChange = onQueryChanged,
                    placeholder = stringResource(R.string.contacts_discover_search_hint),
                    modifier = Modifier.padding(horizontal = MeeshySpacing.lg),
                )
            }
            resultsSection(state, onRetry, onAdd, onAccept, onDecline, onCancel, onOpenProfile)
        }
    }
}

internal fun androidx.compose.foundation.lazy.LazyListScope.resultsSection(
    state: DiscoverUiState,
    onRetry: () -> Unit,
    onAdd: (String) -> Unit,
    onAccept: (String) -> Unit,
    onDecline: (String) -> Unit,
    onCancel: (String) -> Unit,
    onOpenProfile: (String) -> Unit,
    onPreview: ((PreviewSubject) -> Unit)? = null,
) {
    when {
        state.isLoading && state.rows.isEmpty() -> item(key = "loading", contentType = "state") {
            if (state.isSearchActive) SearchSpinner() else PeopleListSkeleton()
        }
        state.errorMessage != null && state.rows.isEmpty() -> item(key = "error", contentType = "state") {
            ErrorState(onRetry)
        }
        state.isNoResults -> item(key = "no-results", contentType = "state") {
            NoResults()
        }
        state.isSuggestionsEmpty -> item(key = "suggestions-empty", contentType = "state") {
            Hint(stringResource(R.string.contacts_discover_suggestions_empty))
        }
        state.showEmptyPrompt -> item(key = "prompt", contentType = "state") {
            Hint(stringResource(R.string.contacts_discover_prompt))
        }
        else -> {
            if (state.isShowingSuggestions) {
                item(key = "suggestions-title", contentType = "title") {
                    Text(
                        text = stringResource(R.string.contacts_discover_suggestions_title),
                        fontSize = MeeshyFontSize.label,
                        fontWeight = FontWeight.SemiBold,
                        color = MeeshyTheme.tokens.textSecondary,
                        modifier = Modifier.padding(horizontal = MeeshySpacing.lg),
                    )
                }
            }
            items(count = state.rows.size, key = { state.rows[it].user.id }, contentType = { "person" }) { index ->
                val row = state.rows[index]
                CascadeIn(index = index) {
                    ResultRow(
                        row = row,
                        onAdd = { onAdd(row.user.id) },
                        onAccept = { onAccept(row.user.id) },
                        onDecline = { onDecline(row.user.id) },
                        onCancel = { onCancel(row.user.id) },
                        onOpenProfile = { onOpenProfile(row.user.id) },
                        onPreview = onPreview?.let { preview -> row.previewSubject()?.let { subject -> { preview(subject) } } },
                    )
                }
            }
        }
    }
}

/** Retard d'apparition de la ligne [index] dans la cascade (iOS `.delay(Double(index) * 0.04)`). */
internal fun cascadeDelayMillis(index: Int): Long = index.coerceAtLeast(0) * CASCADE_STEP_MILLIS

private const val CASCADE_STEP_MILLIS = 40L

/** Apparition en ressort (réponse 0,4 / amortissement 0,8) décalée par rang ; sans mouvement si l'utilisateur le réduit. */
@Composable
private fun CascadeIn(index: Int, content: @Composable () -> Unit) {
    val reduce = LocalReduceMotion.current
    val progress = remember { Animatable(if (reduce) 1f else 0f) }
    LaunchedEffect(Unit) {
        if (reduce) return@LaunchedEffect
        kotlinx.coroutines.delay(cascadeDelayMillis(index.coerceAtMost(CASCADE_MAX_INDEX)))
        progress.animateTo(1f, spring(dampingRatio = 0.8f, stiffness = 400f))
    }
    Box(
        modifier = Modifier.graphicsLayer {
            alpha = progress.value
            translationY = (1f - progress.value) * CASCADE_RISE_PX
        },
    ) { content() }
}

private const val CASCADE_MAX_INDEX = 12
private const val CASCADE_RISE_PX = 24f

/** Capsule indigo désactivée à 40 % d'opacité (iOS `indigo500.opacity(0.4)`). */
internal const val DISABLED_ALPHA = 0.4f

/**
 * Une personne de l'annuaire : son identité ouvre le profil, son contrôle de connexion suit. Une demande REÇUE s'y répond
 * en toutes lettres (vue Amis v3, O2) ; un appui long, sur l'identité comme sur le contrôle, ouvre l'aperçu ([onPreview], K1).
 */
@OptIn(ExperimentalFoundationApi::class)
@Composable
internal fun ResultRow(
    row: DiscoverRow,
    onAdd: () -> Unit,
    onAccept: () -> Unit,
    onDecline: () -> Unit,
    onCancel: () -> Unit,
    onOpenProfile: () -> Unit,
    onPreview: (() -> Unit)? = null,
) {
    val previewLabel = stringResource(R.string.contacts_preview_a11y)
    val haptics = rememberMeeshyHaptics()
    val user: UserSearchResult = row.user
    val name = user.displayName?.takeIf { it.isNotBlank() } ?: user.username.ifBlank { "?" }
    val viewProfile = stringResource(R.string.contacts_discover_view_profile)
    val canOpen = user.id.isNotBlank()
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .padding(horizontal = MeeshySpacing.lg, vertical = MeeshySpacing.xs),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.mdPlus),
    ) {
        Row(
            modifier = Modifier
                .weight(1f)
                .combinedClickable(
                    enabled = canOpen,
                    role = Role.Button,
                    onClickLabel = viewProfile,
                    onLongClickLabel = previewLabel.takeIf { onPreview != null },
                    onLongClick = onPreview?.let { preview ->
                        {
                            haptics.medium()
                            preview()
                        }
                    },
                    onClick = onOpenProfile,
                ),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.mdPlus),
        ) {
            PersonAvatar(
                name = name,
                imageUrl = user.avatar,
                presence = rememberPresence(user.id, user.servedPresence()),
                userId = user.id.ifBlank { null },
            )
            Column(modifier = Modifier.weight(1f)) {
                Text(
                    text = name,
                    fontSize = MeeshyFontSize.label,
                    fontWeight = FontWeight.SemiBold,
                    color = MeeshyTheme.tokens.textPrimary,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
                user.username.takeIf { it.isNotBlank() }?.let {
                    Text(
                        text = "@$it",
                        fontSize = MeeshyFontSize.caption,
                        color = MeeshyTheme.tokens.textMuted,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
            }
        }
        PreviewOnLongPress(onPreview = onPreview) {
            ConnectControl(
                action = row.connect,
                userName = name,
                accent = MeeshyPalette.Indigo500,
                onAdd = onAdd,
                onAccept = onAccept,
                onDecline = onDecline,
                onCancel = onCancel,
                labelledAnswers = true,
            )
        }
    }
}

@Composable
private fun SearchSpinner() {
    Box(Modifier.fillMaxWidth().padding(top = MeeshySpacing.xl), contentAlignment = Alignment.Center) {
        CircularProgressIndicator(color = MeeshyPalette.Indigo500)
    }
}

@Composable
private fun NoResults() {
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .padding(top = MeeshySpacing.xxxl)
            .semantics(mergeDescendants = true) { },
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(MeeshySpacing.md),
    ) {
        Icon(
            Icons.Filled.Search,
            contentDescription = null,
            tint = MeeshyTheme.tokens.textMuted.copy(alpha = DISABLED_ALPHA),
            modifier = Modifier.size(40.dp),
        )
        Text(
            text = stringResource(R.string.contacts_discover_no_results),
            fontSize = MeeshyFontSize.label,
            fontWeight = FontWeight.Medium,
            color = MeeshyTheme.tokens.textMuted,
        )
    }
}

@Composable
private fun Hint(message: String) {
    Text(
        text = message,
        fontSize = MeeshyFontSize.label,
        color = MeeshyTheme.tokens.textSecondary,
        modifier = Modifier.fillMaxWidth().padding(MeeshySpacing.xxxl),
    )
}

@Composable
private fun ErrorState(onRetry: () -> Unit) {
    Column(
        modifier = Modifier.fillMaxWidth().padding(MeeshySpacing.xxxl),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(MeeshySpacing.md),
    ) {
        Text(
            text = stringResource(R.string.contacts_discover_error),
            fontSize = MeeshyFontSize.label,
            color = MeeshyTheme.tokens.textSecondary,
        )
        OutlinedButton(onClick = onRetry) { Text(stringResource(R.string.contacts_list_retry)) }
    }
}
