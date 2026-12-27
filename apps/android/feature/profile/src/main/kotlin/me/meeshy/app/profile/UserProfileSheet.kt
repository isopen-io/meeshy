package me.meeshy.app.profile

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.SheetValue
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.paneTitle
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.launch
import me.meeshy.feature.profile.R
import me.meeshy.sdk.model.appearance.AppearanceCatalog
import me.meeshy.sdk.model.profile.InCommonMediaKind
import me.meeshy.sdk.model.profile.ProfileSheetUser
import me.meeshy.ui.accessibility.MeeshyMinTapTarget
import me.meeshy.ui.component.ConnectionFeedbackHost
import me.meeshy.ui.component.FeedbackKind
import me.meeshy.ui.component.FeedbackToastHost
import me.meeshy.ui.component.FeedbackToastRequest
import me.meeshy.ui.component.MeeshyAvatar
import me.meeshy.ui.component.people.BlockConfirmDialog
import me.meeshy.ui.component.chrome.MeeshyGlassSurface
import me.meeshy.ui.component.kit.MeeshyStateArt
import me.meeshy.ui.component.kit.MeeshyStateBlock
import me.meeshy.ui.component.kit.MeeshyStateBlockAction
import me.meeshy.ui.component.kit.MeeshyStateBlockKind
import me.meeshy.ui.component.kit.MeeshyStatusCapsule
import me.meeshy.ui.component.kit.MeeshyStatusCapsuleEdge
import me.meeshy.ui.component.kit.MeeshyStatusCapsuleKind
import me.meeshy.ui.haptics.rememberMeeshyHaptics
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshyPalette
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.theme.MeeshyTheme
import me.meeshy.ui.theme.hexColor

/** Largeur bornée de la feuille sur tablette et pliable (miroir de `adaptiveWideSheet` iOS). */
val PROFILE_SHEET_MAX_WIDTH: Dp = 640.dp

internal const val PROFILE_SHEET_CLOSE_TAG = "profile-sheet-close"

/**
 * La fiche s'ouvre en entier, comme le plein écran d'iOS (`profileCover`, #21930) : la demi-hauteur ne montrait que
 * l'en-tête et les onglets, et rien de ce qu'ils annoncent.
 */
internal object ProfileSheetPresentation {
    const val SKIPS_HALF_HEIGHT: Boolean = true
}
private val CLOSE_VISUAL_SIZE = 36.dp

/**
 * La fiche d'une personne, présentée en feuille d'où que l'on vienne (miroir de `UserProfileSheet`
 * iOS) : ouverte en entier, largeur bornée à [PROFILE_SHEET_MAX_WIDTH], fond
 * `backgroundPrimary`, contenu sous la barre d'état et bouton Fermer en verre toujours présent. Le
 * geste retour système, le glissement et le voile la ferment par [onDismiss]. Les sorties passent par
 * [environment], fourni par `:app`.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun UserProfileSheet(
    user: ProfileSheetUser,
    onDismiss: () -> Unit,
    environment: ProfileSheetEnvironment = ProfileSheetEnvironment(),
    viewModel: UserProfileSheetViewModel = hiltViewModel(),
    actionsViewModel: ProfileActionsViewModel = hiltViewModel(),
    bannerViewModel: ProfileBannerViewModel = hiltViewModel(),
    sharedConversationsViewModel: ProfileSharedConversationsViewModel = hiltViewModel(),
    inCommonViewModel: ProfileInCommonViewModel = hiltViewModel(),
) {
    LaunchedEffect(user) { viewModel.onEvent(UserProfileSheetEvent.Open(user)) }
    DisposableEffect(viewModel) { onDispose { viewModel.onEvent(UserProfileSheetEvent.Closed) } }
    val served by viewModel.state.collectAsStateWithLifecycle()
    val state = served.presentedFor(user)
    val actionsState by actionsViewModel.state.collectAsStateWithLifecycle()
    val catalog by bannerViewModel.catalog.collectAsStateWithLifecycle()
    val sharedConversations by sharedConversationsViewModel.state.collectAsStateWithLifecycle()
    val inCommon by inCommonViewModel.state.collectAsStateWithLifecycle()
    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = ProfileSheetPresentation.SKIPS_HALF_HEIGHT)
    val scope = rememberCoroutineScope()
    val latestDismiss by rememberUpdatedState(onDismiss)
    val close: () -> Unit = remember(sheetState, scope) {
        { scope.launch { sheetState.hide() }.invokeOnCompletion { latestDismiss() } }
    }
    val toasts = remember { MutableSharedFlow<FeedbackToastRequest>(extraBufferCapacity = 4) }
    var reportChoiceOpen by remember { mutableStateOf(false) }
    var blockConfirmOpen by remember { mutableStateOf(false) }
    ProfileSheetActionsBinding(state, actionsViewModel, environment, toasts)
    val sharedId = state.profile?.id?.takeIf { it.isNotBlank() && !state.isSelf }
    LaunchedEffect(sharedId) { sharedId?.let(sharedConversationsViewModel::load) }
    LaunchedEffect(sharedId) { sharedId?.let { inCommonViewModel.load(it) } }
    val servedDecor = state.profile?.servedDecor
    LaunchedEffect(servedDecor, catalog) { servedDecor?.let(bannerViewModel::request) }
    ModalBottomSheet(
        onDismissRequest = onDismiss,
        sheetState = sheetState,
        sheetMaxWidth = PROFILE_SHEET_MAX_WIDTH,
        containerColor = MeeshyTheme.tokens.backgroundPrimary,
        dragHandle = null,
        contentWindowInsets = { WindowInsets(0, 0, 0, 0) },
    ) {
        Box {
            UserProfileSheetBody(
                state = state,
                actionsState = actionsState,
                environment = environment,
                isExpanded = sheetState.targetValue == SheetValue.Expanded,
                onClose = close,
                onRetry = { viewModel.onEvent(UserProfileSheetEvent.Retry) },
                actions = actionsViewModel.callbacks(state, environment, onBlockRequest = { blockConfirmOpen = true }) { reportChoiceOpen = true },
                catalog = catalog,
                sharedConversations = sharedConversations,
                inCommon = inCommon,
                onSelectInCommonFilter = inCommonViewModel::select,
            )
            ConnectionFeedbackHost(feedback = actionsViewModel.connectionFeedback)
            FeedbackToastHost(toasts = toasts)
            if (blockConfirmOpen) {
                BlockConfirmDialog(
                    displayName = state.profile?.let { it.displayName ?: it.username } ?: state.user.resolvedDisplayName,
                    fallbackName = stringResource(R.string.profile_block_fallback_name),
                    title = stringResource(R.string.profile_block_confirm_title),
                    message = { name -> stringResource(R.string.profile_block_confirm_message, name) },
                    confirmLabel = stringResource(R.string.profile_block_confirm_action),
                    cancelLabel = stringResource(R.string.profile_block_cancel),
                    onConfirm = {
                        blockConfirmOpen = false
                        actionsViewModel.block()
                    },
                    onDismiss = { blockConfirmOpen = false },
                )
            }
            if (reportChoiceOpen) {
                ProfileReportSheet(
                    displayName = state.profile?.let { it.displayName ?: it.username } ?: state.user.resolvedDisplayName,
                    alreadyBlocked = actionsState.plan?.canBlock != true,
                    onSend = { submission ->
                        reportChoiceOpen = false
                        actionsViewModel.report(submission.reason)
                        if (submission.alsoBlock) actionsViewModel.block()
                    },
                    onMoreDetails = {
                        reportChoiceOpen = false
                        state.profile?.let { environment.onReport(it.id, it.username) }
                    },
                    onDismiss = { reportChoiceOpen = false },
                )
            }
        }
    }
}

/** Relie les actions à la personne résolue et route leurs sorties (conversation, toasts). */
@Composable
private fun ProfileSheetActionsBinding(
    state: UserProfileSheetUiState,
    actionsViewModel: ProfileActionsViewModel,
    environment: ProfileSheetEnvironment,
    toasts: MutableSharedFlow<FeedbackToastRequest>,
) {
    val resolvedId = state.profile?.id?.takeIf { it.isNotBlank() }
    LaunchedEffect(resolvedId, state.isSelf) {
        val id = resolvedId ?: return@LaunchedEffect
        if (!state.isSelf) {
            actionsViewModel.bind(
                id,
                isAnonymous = state.user.isAnonymous || state.profile?.isAnonymous == true,
                callsAvailable = environment.onCall != null,
            )
        }
    }
    val standing = state.standing
    LaunchedEffect(resolvedId, standing) {
        if (resolvedId != null && standing != null && !state.isSelf) actionsViewModel.stand(resolvedId, standing)
    }
    val latest by rememberUpdatedState(environment)
    val haptics = rememberMeeshyHaptics()
    LaunchedEffect(actionsViewModel) {
        actionsViewModel.events.collect { event ->
            when (event) {
                is ProfileActionEvent.OpenConversation -> latest.onOpenConversation(event.conversationId)
                is ProfileActionEvent.Toast -> {
                    if (event.feedback.isError) haptics.error() else haptics.success()
                    toasts.tryEmit(event.feedback.toToastRequest())
                }
                is ProfileActionEvent.Call -> latest.onCall?.invoke(event.request)
            }
        }
    }
}

private fun ProfileActionsViewModel.callbacks(
    state: UserProfileSheetUiState,
    environment: ProfileSheetEnvironment,
    onBlockRequest: () -> Unit,
    onReportChoice: () -> Unit,
): ProfileActionCallbacks = ProfileActionCallbacks(
    onSendMessage = this::sendMessage,
    onRequest = this::requestConnection,
    onCancel = this::cancelConnection,
    onResend = this::resendConnection,
    onAccept = this::acceptConnection,
    onDecline = this::declineConnection,
    onBlock = onBlockRequest,
    onUnblock = this::unblock,
    onRaise = this::requestRaise,
    onLower = this::lowerCircle,
    onActionsShown = this::openActions,
    onReport = { if (state.profile != null) onReportChoice() },
    onCall = { isVideo ->
        call(isVideo, state.profile?.let { it.displayName ?: it.username } ?: state.user.resolvedDisplayName)
    },
)

/**
 * Le corps de la feuille, projection mince de [UserProfileSheetUiState] : squelette sur cache vide,
 * échec + Réessayer, « Personne ici » + Retour, ou la fiche peinte — chacun en UN SEUL défilement. Le
 * bouton Fermer reste au-dessus de tout (barre compacte comprise), en haut au début ; la feuille
 * porte le nom de la personne comme titre de volet (TalkBack), sauf « Personne ici », qui ne nomme personne.
 */
@Composable
internal fun UserProfileSheetBody(
    state: UserProfileSheetUiState,
    actionsState: ProfileActionsState,
    environment: ProfileSheetEnvironment,
    isExpanded: Boolean,
    onClose: () -> Unit,
    onRetry: () -> Unit,
    actions: ProfileActionCallbacks,
    catalog: AppearanceCatalog? = null,
    sharedConversations: ProfileSharedConversationsState = ProfileSharedConversationsState(),
    inCommon: ProfileInCommonState = ProfileInCommonState(),
    onSelectInCommonFilter: (InCommonMediaKind) -> Unit = {},
) {
    val accent = hexColor(state.accentHex, MeeshyPalette.Indigo500)
    val title = if (state.content == ProfileSheetContent.Nobody) {
        stringResource(R.string.profile_state_nobody_title)
    } else {
        state.profile?.let { it.displayName ?: it.username } ?: state.user.resolvedDisplayName
    }
    Box(
        modifier = Modifier
            .fillMaxWidth()
            .semantics { paneTitle = title },
    ) {
        when (state.content) {
            ProfileSheetContent.Skeleton -> ProfileSheetPlaceholderList { ProfileSheetSkeleton() }
            ProfileSheetContent.Failed -> ProfileSheetPlaceholderList {
                ProfileSheetFailed(state.user, accent, isOffline = state.isOffline, onRetry = onRetry)
            }
            ProfileSheetContent.Nobody -> ProfileSheetPlaceholderList { ProfileSheetNobody(onBack = onClose) }
            ProfileSheetContent.Loaded -> ProfileSheetLoadedContent(
                state = state,
                actionsState = actionsState,
                environment = environment,
                accent = accent,
                catalog = catalog,
                isExpanded = isExpanded,
                actions = actions,
                sharedConversations = sharedConversations,
                inCommon = inCommon,
                onSelectInCommonFilter = onSelectInCommonFilter,
            )
        }
        if (state.content == ProfileSheetContent.Loaded && state.showsOfflineCapsule) {
            MeeshyStatusCapsule(
                message = stringResource(R.string.profile_state_cached_message),
                icon = MeeshyIcons.WifiOff,
                kind = MeeshyStatusCapsuleKind.Info,
                edge = MeeshyStatusCapsuleEdge.Top,
                modifier = Modifier
                    .align(Alignment.TopCenter)
                    .then(if (isExpanded) Modifier.statusBarsPadding() else Modifier)
                    .padding(top = MeeshySpacing.xs, start = MeeshyMinTapTarget + MeeshySpacing.xs, end = MeeshySpacing.md),
            )
        }
        ProfileSheetCloseButton(
            onClose = onClose,
            modifier = Modifier
                .align(Alignment.TopStart)
                .then(if (isExpanded) Modifier.statusBarsPadding() else Modifier)
                .padding(start = MeeshySpacing.xs, top = MeeshySpacing.xs),
        )
    }
}

/** Un état sans profil peint (squelette, panne, refus), dans le même défilement unique. */
@Composable
private fun ProfileSheetPlaceholderList(content: @Composable ColumnScope.() -> Unit) {
    LazyColumn(modifier = Modifier.fillMaxWidth(), contentPadding = PaddingValues(bottom = MeeshySpacing.xxxl)) {
        item(key = "placeholder", contentType = "placeholder") {
            Column(
                modifier = Modifier.fillMaxWidth(),
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.spacedBy(MeeshySpacing.lg),
                content = content,
            )
        }
    }
}

/** La fiche qui n'a pas pu se charger sur cache vide : ce que l'on sait de la personne, puis le bloc d'état. */
@Composable
private fun ProfileSheetFailed(user: ProfileSheetUser, accent: Color, isOffline: Boolean, onRetry: () -> Unit) {
    Box(Modifier.height(ProfileSheetLayout.TOP_CLEARANCE))
    MeeshyAvatar(
        name = user.resolvedDisplayName,
        size = 96.dp,
        containerColor = accent,
        imageUrl = user.avatarUrl,
    )
    ProfileSheetIdentity(user)
    MeeshyStateBlock(
        kind = if (isOffline) MeeshyStateBlockKind.Offline else MeeshyStateBlockKind.Error,
        title = stringResource(if (isOffline) R.string.profile_state_offline_title else R.string.profile_state_error_title),
        message = stringResource(if (isOffline) R.string.profile_state_offline_message else R.string.profile_state_error_message),
        primary = MeeshyStateBlockAction(title = stringResource(R.string.common_retry), perform = onRetry),
        art = MeeshyStateArt.Glyph,
        tint = accent,
    )
}

/**
 * « Personne ici » : un profil introuvable, privé ou qui nous a bloqués ont le même écran — rien n'y dit pourquoi, et
 * aucune identité n'y reste. La seule sortie est « Retour ».
 */
@Composable
private fun ProfileSheetNobody(onBack: () -> Unit) {
    Box(Modifier.height(ProfileSheetLayout.TOP_CLEARANCE))
    MeeshyStateBlock(
        kind = MeeshyStateBlockKind.Denied,
        title = stringResource(R.string.profile_state_nobody_title),
        message = stringResource(R.string.profile_state_nobody_message),
        primary = MeeshyStateBlockAction(title = stringResource(R.string.profile_state_nobody_back), perform = onBack),
        art = MeeshyStateArt.Glyph,
    )
}

/**
 * Le bouton Fermer en verre (miroir de `closeButton` iOS) : visuel de 36 dp, cible de 48 dp, libellé
 * « Fermer » et action annoncée « Ferme le profil ».
 */
@Composable
internal fun ProfileSheetCloseButton(onClose: () -> Unit, modifier: Modifier = Modifier) {
    Box(
        modifier = modifier
            .size(MeeshyMinTapTarget)
            .clip(CircleShape)
            .clickable(
                onClickLabel = stringResource(R.string.profile_close_hint),
                role = Role.Button,
                onClick = onClose,
            )
            .testTag(PROFILE_SHEET_CLOSE_TAG),
        contentAlignment = Alignment.Center,
    ) {
        MeeshyGlassSurface(modifier = Modifier.size(CLOSE_VISUAL_SIZE), shape = CircleShape) {
            Icon(
                imageVector = MeeshyIcons.Close,
                contentDescription = stringResource(R.string.common_close),
                tint = MeeshyTheme.tokens.textPrimary,
                modifier = Modifier.align(Alignment.Center).size(18.dp),
            )
        }
    }
}

internal object ProfileSheetLayout {
    /** La place du bouton Fermer au-dessus d'une fiche sans bannière. */
    val TOP_CLEARANCE: Dp = 56.dp
}

private fun ProfileActionFeedback.toToastRequest(): FeedbackToastRequest = FeedbackToastRequest(
    messageRes = when (this) {
        ProfileActionFeedback.UserBlocked -> R.string.profile_toast_user_blocked
        ProfileActionFeedback.BlockFailed -> R.string.profile_toast_block_failed
        ProfileActionFeedback.UserUnblocked -> R.string.profile_toast_user_unblocked
        ProfileActionFeedback.UnblockFailed -> R.string.profile_toast_unblock_failed
        ProfileActionFeedback.OpenConversationFailed -> R.string.profile_open_conversation_error
        ProfileActionFeedback.CallNotPlaced -> R.string.profile_call_not_placed
        ProfileActionFeedback.RaiseSent -> me.meeshy.ui.R.string.connection_toast_request_sent
        ProfileActionFeedback.RaiseFailed -> me.meeshy.ui.R.string.connection_toast_request_send_failed
        ProfileActionFeedback.LowerFailed -> me.meeshy.ui.R.string.circles_notice_lower_failed
        ProfileActionFeedback.ReportSent -> R.string.profile_toast_report_sent
        ProfileActionFeedback.ReportFailed -> R.string.profile_toast_report_failed
    },
    kind = if (isError) FeedbackKind.Error else FeedbackKind.Success,
)
