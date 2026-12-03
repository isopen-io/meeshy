package me.meeshy.app.calls

import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import me.meeshy.feature.calls.R
import me.meeshy.sdk.call.camera.CallCameraZoom
import me.meeshy.sdk.model.FriendRequestUser
import me.meeshy.sdk.model.friend.resolvedName
import me.meeshy.sdk.model.call.CallInvitedUser
import me.meeshy.sdk.model.call.GroupStageTapOutcome
import me.meeshy.sdk.model.call.GroupStageTapRule
import me.meeshy.sdk.model.call.group.CallInviteCandidates
import me.meeshy.sdk.model.call.group.GroupCallFullScreenLevel
import me.meeshy.sdk.model.call.group.GroupCallGridLayout
import me.meeshy.sdk.model.call.group.GroupCallSpotlight
import me.meeshy.sdk.model.call.group.GroupCallSpotlightButton
import me.meeshy.sdk.model.call.group.GroupCallSpotlightChoice
import me.meeshy.sdk.model.call.group.GroupCallStageFocus
import me.meeshy.sdk.model.call.group.GroupCallStageLaw
import me.meeshy.sdk.model.call.group.GroupCallStageTile
import me.meeshy.ui.component.MeeshyAvatar
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshySpacing
import org.webrtc.EglBase
import org.webrtc.VideoTrack

/** `true` quand la scène de groupe remplace celle du duo (#13740) : deux membres distants, ou un membre du maillage. */
internal fun groupStageShown(state: CallUiState, mesh: GroupCallMeshUi): Boolean =
    state.showsConnectedLayout && GroupCallStageLaw.isShown(mesh.isActive, mesh.roster)

/**
 * La scène d'un appel de groupe (iOS `GroupCallStageView`), posée ENTRE l'en-tête et la pilule. Grille par défaut :
 * les membres dans l'ordre d'arrivée, puis MOI en dernier (P11.3) — la grille ne se réagence jamais, même quand quelqu'un
 * parle. Toucher une vignette la met à la une avec la pellicule des autres ([GroupCallSpotlight], ma vignette comprise,
 * toujours en queue) ; un partage d'écran d'un membre y monte seul ; « Revenir à la grille » rend la grille. Le choix reste
 * LOCAL, jamais partagé. D'une disposition à l'autre chaque vignette garde son identité (P14.10) : elle change de place
 * par un mouvement de transformation et d'opacité, sans que sa vidéo soit recréée.
 */
@Composable
internal fun CallGroupStage(
    state: CallUiState,
    mesh: GroupCallMeshUi,
    localTrack: VideoTrack?,
    primaryTrack: VideoTrack?,
    eglContext: EglBase.Context,
    isChromeVisible: Boolean,
    isFullScreen: Boolean,
    onFullScreenChange: (Boolean) -> Unit,
    onStageTap: (() -> Unit)?,
    modifier: Modifier = Modifier,
    onFocusChange: (GroupCallStageFocus) -> Unit = {},
    /** U1.10 · #8550 : la capsule de la une se range avec les contrôles (`CallChromeElement.FeaturedCapsule`). */
    isCapsuleVisible: Boolean = true,
    /** Un toucher reçu sur la capsule rangée rallume le chrome. */
    onChromeRevive: () -> Unit = {},
    /** L4.1 · W2 : la fenêtre est de hauteur compacte (`CallGroupStageSizing`) — la rangée de quatre n'a lieu qu'alors. */
    isCompactHeight: Boolean = false,
    /** U1.14 · #18181 : le zoom de MA caméra, quand ma vignette est à la une. */
    selfCameraZoom: CallCameraZoom? = null,
) {
    val tiles = groupStageTiles(state, mesh, localTrack, primaryTrack)
    var choice by remember { mutableStateOf<GroupCallSpotlightChoice?>(null) }
    val isAnnouncedByBanner = state.isPeerScreenSharing && GroupCallSpotlight.sharerId(tiles) == mesh.primaryUserId
    CallGroupSharerEffects(tiles, isAnnouncedByBanner) { oldSharer, newSharer ->
        choice = GroupCallSpotlight.choiceAfterSharerChanged(choice, oldSharer, newSharer)
    }
    val focus = GroupCallSpotlight.focus(tiles, choice)
    val screenZoom = remember(focus) { CallReceivedScreenZoom() }
    CallGroupFocusEffects(focus, isFullScreen, onFullScreenChange, onFocusChange)

    val haptics = LocalHapticFeedback.current
    val choose: (GroupCallSpotlightChoice) -> Unit = { next ->
        haptics.performHapticFeedback(HapticFeedbackType.TextHandleMove)
        choice = next
    }
    val onGrid = { choose(GroupCallSpotlightChoice.Grid) }
    val fullScreen = rememberCallSpotlightLevel(focus, isFullScreen, onFullScreenChange, onGrid)
    val chromeShown = GroupCallSpotlight.isChromeShown(isFullScreen, isControlsVisible = isChromeVisible, isCapsuleVisible = isCapsuleVisible)
    val scope = CallGroupStageScope(
        trackOf = stageTrackOf(mesh, localTrack, primaryTrack),
        eglContext = eglContext,
        mirrorsLocal = state.isFrontCamera,
        onTileTap = { tile ->
            when (GroupStageTapRule.outcome(chromeShown)) {
                GroupStageTapOutcome.RevealChrome -> onStageTap?.invoke()
                GroupStageTapOutcome.Spotlight -> choose(GroupCallSpotlightChoice.Tile(tile.id))
            }
        },
        contentOf = rememberCallGroupTileContents(tiles.map { it.id }),
    )
    val stageLabel = stringResource(R.string.call_group_stage)
    val stageModifier = modifier.semantics { contentDescription = stageLabel }
    val spotlight = focus as? GroupCallStageFocus.Spotlight
    val featured = spotlight?.let { focused -> tiles.firstOrNull { it.id == focused.tileId } }
    val level = fullScreen.level
    BoxWithConstraints(stageModifier) {
        val staged = scope.copy(motionOf = rememberCallStageMotion(tiles.map { it.id }, focus, level.hidesStrip, maxWidth, maxHeight, isCompactHeight))
        val isLandscape = maxWidth > maxHeight
        if (spotlight == null || featured == null) {
            CallGroupGrid(tiles, staged, isLandscape, isCompactHeight, onStageTap, Modifier.fillMaxSize())
        } else {
            CallGroupSpotlightStage(
                tiles = tiles,
                featured = featured,
                isScreenShare = spotlight.isScreenShare,
                level = level,
                isLandscape = isLandscape,
                screenZoom = screenZoom,
                onStageTap = onStageTap,
                scope = staged,
                modifier = Modifier.fillMaxSize(),
                selfCameraZoom = selfCameraZoom,
                isChipVisible = isCapsuleVisible,
                onChromeRevive = onChromeRevive,
            )
        }
        CallGroupStageCapsule(tiles, featured?.id, focus, fullScreen, maxWidth, maxHeight, isCompactHeight, isCapsuleVisible, onChromeRevive)
    }
}

/** La capsule de la une, posée sur la case de la une ; ses boutons suivent le niveau du plein écran. */
@Composable
private fun CallGroupStageCapsule(
    tiles: List<GroupCallStageTile>,
    featuredId: String?,
    focus: GroupCallStageFocus,
    fullScreen: CallSpotlightLevel,
    width: Dp,
    height: Dp,
    isCompactHeight: Boolean,
    isCapsuleVisible: Boolean,
    onChromeRevive: () -> Unit,
) {
    CallGroupFeaturedCapsule(
        tileIds = tiles.map { it.id },
        featuredId = featuredId,
        focus = focus,
        isStripHidden = fullScreen.level.hidesStrip,
        width = width,
        height = height,
        isCompactHeight = isCompactHeight,
        isChromeVisible = isCapsuleVisible,
        buttons = fullScreen.buttons,
        onRevive = onChromeRevive,
        onButton = fullScreen.onButton,
    )
}

/** Le niveau du plein écran de la une, les boutons de sa capsule et ce qu'ils font (loi 15, #17961). */
private class CallSpotlightLevel(
    val level: GroupCallFullScreenLevel,
    val buttons: List<GroupCallSpotlightButton>,
    val onButton: (GroupCallSpotlightButton) -> Unit,
)

/**
 * #17961 (2026-11-14) — « Plein écran » monte d'un niveau à chaque appui, jusqu'au plein écran total pour un écran
 * partagé ; « Quitter » (glyphe rentrer) en redescend d'un ; « Revenir à la grille » sort de tout, et c'est le retour à
 * la grille qui rend le plein écran ([CallGroupFocusEffects]). Le vœu du total tombe avec la une qui change.
 */
@Composable
private fun rememberCallSpotlightLevel(
    focus: GroupCallStageFocus,
    isFullScreen: Boolean,
    onFullScreenChange: (Boolean) -> Unit,
    onGrid: () -> Unit,
): CallSpotlightLevel {
    var wantsTotal by remember(focus) { mutableStateOf(false) }
    val isScreenShare = (focus as? GroupCallStageFocus.Spotlight)?.isScreenShare == true
    val level = GroupCallSpotlight.fullScreenLevel(isFullScreen, wantsTotal, isScreenShare)
    val onButton: (GroupCallSpotlightButton) -> Unit = { button ->
        if (button == GroupCallSpotlightButton.Grid) {
            onGrid()
        } else {
            val next = GroupCallSpotlight.levelAfter(button, level, isScreenShare)
            wantsTotal = next == GroupCallFullScreenLevel.Total
            if (next.isFullScreen != isFullScreen) onFullScreenChange(next.isFullScreen)
        }
    }
    return CallSpotlightLevel(level, GroupCallSpotlight.capsuleButtons(level, isScreenShare), onButton)
}

/**
 * #18180 — le partage qui change rend la main à la règle (un partage qui COMMENCE prend la une, même après un choix
 * manuel) ; le lecteur d'écran l'annonce, sauf si la bannière du pair, zone vive, le dit déjà.
 */
@Composable
private fun CallGroupSharerEffects(
    tiles: List<GroupCallStageTile>,
    isAnnouncedByBanner: Boolean,
    onSharerChange: (oldSharer: String?, newSharer: String?) -> Unit,
) {
    val sharer = GroupCallSpotlight.sharerId(tiles)
    val lastSharer = remember { mutableStateOf(sharer) }
    val announce = rememberCallAnnouncer()
    val context = LocalContext.current
    val sharerName = tiles.firstOrNull { it.id == sharer }?.displayName.orEmpty()
    val change by rememberUpdatedState(onSharerChange)
    val bannerSays by rememberUpdatedState(isAnnouncedByBanner)
    LaunchedEffect(sharer) {
        val old = lastSharer.value
        if (sharer == old) return@LaunchedEffect
        change(old, sharer)
        if (GroupCallSpotlight.announcesShare(old, sharer, bannerSays) && sharerName.isNotBlank()) {
            announce(context.getString(R.string.call_screen_share_remote_banner, sharerName))
        }
        lastSharer.value = sharer
    }
}

/** Les vignettes de la scène : les membres dans l'ordre d'arrivée, puis MOI en dernier (P11.3). */
@Composable
private fun groupStageTiles(state: CallUiState, mesh: GroupCallMeshUi, localTrack: VideoTrack?, primaryTrack: VideoTrack?): List<GroupCallStageTile> =
    GroupCallStageLaw.tiles(
        roster = mesh.roster,
        localName = stringResource(R.string.call_group_tile_you),
        speakingUserIds = mesh.speakingUserIds,
        isLocalMicMuted = state.isMuted,
        isLocalVideoEnabled = state.isVideoCall && state.isCameraOn && localTrack != null,
        isPrimaryVideoActive = primaryTrack != null && !state.isPeerCameraOff,
    )

/** La vidéo de chaque vignette : la mienne, celle du principal, ou celle du lien du maillage ; rien caméra coupée. */
private fun stageTrackOf(
    mesh: GroupCallMeshUi,
    localTrack: VideoTrack?,
    primaryTrack: VideoTrack?,
): (GroupCallStageTile) -> VideoTrack? = { tile ->
    when {
        !tile.showsVideo -> null
        tile.isLocal -> localTrack
        tile.id == mesh.primaryUserId && !mesh.isPrimaryVacated -> primaryTrack
        else -> mesh.videoTracks[tile.id]
    }
}

/**
 * La grille — iOS `GroupCallStageView.grid` ; l'espace entre les vignettes rallume ou éteint le chrome. Elle se pose
 * dans la composition de la scène (aucune mesure imbriquée) : une vignette qui passe à la une y DÉPLACE son contenu mobile.
 */
@Composable
private fun CallGroupGrid(
    tiles: List<GroupCallStageTile>,
    scope: CallGroupStageScope,
    isLandscape: Boolean,
    isCompactHeight: Boolean,
    onStageTap: (() -> Unit)?,
    modifier: Modifier,
) {
    val stageTap = if (onStageTap != null) {
        Modifier.pointerInput(onStageTap) { detectTapGestures(onTap = { onStageTap() }) }
    } else {
        Modifier
    }
    val layout = GroupCallGridLayout.layout(tiles.size, isLandscape = isLandscape, isCompactHeight = isCompactHeight)
    Column(modifier.then(stageTap), verticalArrangement = Arrangement.spacedBy(STAGE_SPACING)) {
        tiles.chunked(layout.columns).forEach { row ->
            Row(Modifier.fillMaxWidth().weight(1f), horizontalArrangement = Arrangement.spacedBy(STAGE_SPACING)) {
                row.forEach { tile ->
                    key(tile.id) { CallGroupSelectableTile(tile, scope, Modifier.weight(1f).fillMaxSize()) }
                }
                repeat(layout.columns - row.size) { Box(Modifier.weight(1f)) }
            }
        }
    }
}

/**
 * « Ajouter à l'appel » (iOS `CallAddPeopleSheet`) : les amis acceptés qu'on peut encore faire sonner — ni moi,
 * ni ceux déjà dans l'appel, ni ceux qui sonnent déjà. Un toucher fait sonner l'ami et referme la feuille.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun CallAddPeopleSheet(
    selfId: String?,
    primaryUserId: String?,
    mesh: GroupCallMeshUi,
    onDismiss: () -> Unit,
    viewModel: CallInviteViewModel = hiltViewModel(),
) {
    val invite by viewModel.state.collectAsStateWithLifecycle()
    val excluded = CallInviteCandidates.excludedIds(selfId, primaryUserId, mesh.roster, invite.ringing)
    val candidates = CallInviteCandidates.filter(invite.friends, excluded) { it.id }
    ModalBottomSheet(onDismissRequest = onDismiss) {
        Column(Modifier.fillMaxWidth().navigationBarsPadding().padding(bottom = MeeshySpacing.lg)) {
            Row(
                modifier = Modifier.fillMaxWidth().padding(horizontal = MeeshySpacing.lg),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                TextButton(onClick = onDismiss) { Text(stringResource(R.string.call_moderation_cancel)) }
                Text(
                    text = stringResource(R.string.call_invite_sheet_title),
                    style = MaterialTheme.typography.titleMedium,
                    modifier = Modifier.weight(1f).padding(horizontal = MeeshySpacing.md),
                )
            }
            if (invite.isLoaded && candidates.isEmpty()) {
                Text(
                    text = stringResource(R.string.call_invite_sheet_empty),
                    style = MaterialTheme.typography.bodyLarge,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    modifier = Modifier.fillMaxWidth().padding(MeeshySpacing.xl),
                )
            } else {
                LazyColumn {
                    items(candidates, key = { it.id }) { friend ->
                        CallInviteRow(friend) {
                            viewModel.invite(CallInvitedUser(friend.id, friend.username, friend.displayName, friend.avatar))
                            onDismiss()
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun CallInviteRow(friend: FriendRequestUser, onClick: () -> Unit) {
    val name = friend.resolvedName
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .defaultMinSize(minHeight = 56.dp)
            .clickable(role = Role.Button, onClick = onClick)
            .padding(horizontal = MeeshySpacing.xl, vertical = MeeshySpacing.sm),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.md),
    ) {
        MeeshyAvatar(name = name, imageUrl = friend.avatar, size = 40.dp)
        Text(name, style = MaterialTheme.typography.bodyLarge, modifier = Modifier.weight(1f))
        Icon(MeeshyIcons.PersonAdd, contentDescription = null, tint = MaterialTheme.colorScheme.primary)
    }
}

/**
 * Ce que la une entraîne hors de la scène : revenir à la grille, ou quitter la scène, rend le plein écran ; et l'écran
 * apprend ce qui est à la une pour en tirer le ton du verre (loi 3, [callGlassTone]) — la grille, une fois la scène quittée.
 */
@Composable
private fun CallGroupFocusEffects(
    focus: GroupCallStageFocus,
    isFullScreen: Boolean,
    onFullScreenChange: (Boolean) -> Unit,
    onFocusChange: (GroupCallStageFocus) -> Unit,
) {
    val fullScreenChange by rememberUpdatedState(onFullScreenChange)
    val fullScreenNow by rememberUpdatedState(isFullScreen)
    val report by rememberUpdatedState(onFocusChange)
    LaunchedEffect(focus) {
        if (focus == GroupCallStageFocus.Grid && fullScreenNow) fullScreenChange(false)
        report(focus)
    }
    DisposableEffect(Unit) {
        onDispose {
            if (fullScreenNow) fullScreenChange(false)
            report(GroupCallStageFocus.Grid)
        }
    }
}
