package me.meeshy.app.community

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.SegmentedButton
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.SegmentedButtonDefaults
import androidx.compose.material3.SingleChoiceSegmentedButtonRow
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import kotlinx.coroutines.flow.MutableSharedFlow
import me.meeshy.feature.community.R
import me.meeshy.sdk.model.Community
import me.meeshy.sdk.model.CommunityAccess
import me.meeshy.sdk.model.CommunityHeaderMenuItem
import me.meeshy.sdk.model.CommunityJoinRefusal
import me.meeshy.sdk.model.CommunityLoadFailure
import me.meeshy.sdk.model.CommunityDetailAction
import me.meeshy.sdk.model.KernelLinkMark
import me.meeshy.sdk.model.ShareLinkDateFormat
import me.meeshy.sdk.model.banner.EntityBannerSurface
import me.meeshy.sdk.theme.DynamicColorGenerator
import me.meeshy.ui.component.FeedbackKind
import me.meeshy.ui.component.FeedbackToastHost
import me.meeshy.ui.component.FeedbackToastRequest
import me.meeshy.ui.component.MeeshyAvatar
import me.meeshy.ui.component.MeeshyEmptyState
import me.meeshy.ui.component.MeeshySkeletonBox
import me.meeshy.ui.component.avatar.ConversationPeekOverlay
import me.meeshy.ui.component.banner.entityBanner
import me.meeshy.ui.component.banner.entityBannerAvatarOverlap
import me.meeshy.ui.component.conversationPeekSpoken
import me.meeshy.ui.component.kernel.rememberKernelLinkKeep
import me.meeshy.ui.component.rememberConversationPeekers
import me.meeshy.ui.haptics.rememberMeeshyHaptics
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshyPalette
import me.meeshy.ui.theme.MeeshyTheme
import me.meeshy.ui.theme.hexColor
import java.time.Instant
import me.meeshy.ui.component.avatar.avatarCutout

/** L'empreinte de l'avatar de la communauté, qui mord sur sa bannière de la morsure de la loi. */
private val DetailAvatar = 72.dp

/** Ce que l'hôte sait faire depuis le détail ; une destination absente (`null`) retire son bouton plutôt que de le laisser inerte. */
data class CommunityDetailNavigation(
    val onBack: () -> Unit,
    val onOpenChannel: (String) -> Unit,
    val onOpenMembers: ((String) -> Unit)? = null,
    val onInvite: ((String) -> Unit)? = null,
    val onOpenSettings: ((String) -> Unit)? = null,
    val addChannelSheet: (@Composable (communityId: String, onAdded: () -> Unit, onDismiss: () -> Unit) -> Unit)? = null,
    /**
     * L'onglet Publications (#16879), injecté par `:app` depuis la feature du fil : il rend les éléments à verser
     * dans le défilement du détail. [SnackbarHostState] reçoit les retours des gestes des cartes. Absent, l'onglet
     * garde son état vide. `canPublish` ([CommunityAccess.canPublishPosts], #21456) décide si l'onglet offre d'y publier.
     */
    val postsItems: (@Composable (communityId: String, canPublish: Boolean, snackbar: SnackbarHostState) -> (LazyListScope.() -> Unit))? = null,
)

/**
 * Le détail d'une communauté (iOS `CommunityDetailScreen`) : bannière + avatar qui chevauche, stats,
 * rangée d'actions selon les droits, onglets Channels / Feed. Tout vient du cache d'abord.
 */
@Composable
fun CommunityDetailScreen(
    navigation: CommunityDetailNavigation,
    viewModel: CommunityDetailViewModel = hiltViewModel(),
) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    val haptics = rememberMeeshyHaptics()
    val toasts = remember { MutableSharedFlow<FeedbackToastRequest>(extraBufferCapacity = 1) }
    var confirmLeave by remember { mutableStateOf(false) }
    var showAddChannel by remember { mutableStateOf(false) }
    var showReport by remember { mutableStateOf(false) }
    val snackbar = remember { SnackbarHostState() }

    LaunchedEffect(viewModel) {
        viewModel.effects.collect { effect ->
            when (effect) {
                CommunityDetailEffect.Left -> navigation.onBack()
                CommunityDetailEffect.Joined -> haptics.success()
                CommunityDetailEffect.ActionFailed -> {
                    haptics.error()
                    toasts.emit(FeedbackToastRequest(R.string.community_action_failed, FeedbackKind.Error))
                }
                CommunityDetailEffect.Reported -> {
                    haptics.success()
                    toasts.emit(FeedbackToastRequest(R.string.community_report_success, FeedbackKind.Success))
                }
                CommunityDetailEffect.ReportUnreachable -> {
                    haptics.error()
                    toasts.emit(FeedbackToastRequest(R.string.community_report_not_found, FeedbackKind.Error))
                }
                CommunityDetailEffect.ReportFailed -> {
                    haptics.error()
                    toasts.emit(FeedbackToastRequest(R.string.community_report_error, FeedbackKind.Error))
                }
            }
        }
    }

    Box(Modifier.fillMaxSize().background(MeeshyTheme.tokens.backgroundPrimary)) {
        val community = state.community
        val access = state.access
        when {
            community != null && access != null -> LoadedDetail(
                state = state,
                community = community,
                access = access,
                navigation = navigation,
                onTab = viewModel::selectTab,
                onJoin = viewModel::join,
                onLeave = { confirmLeave = true },
                onAddChannel = { showAddChannel = true },
                onReport = { showReport = true },
                onLoadMoreChannels = viewModel::loadMoreChannels,
                snackbar = snackbar,
            )
            state.showError -> state.failure?.let { failure ->
                LoadFailureState(failure = failure, onRetry = viewModel::retry, onBack = navigation.onBack)
            }
            else -> DetailSkeleton()
        }
        if (community == null) {
            CommunityRoundButton(
                icon = MeeshyIcons.Back,
                description = stringResource(R.string.community_back),
                onClick = navigation.onBack,
                modifier = Modifier.statusBarsPadding().padding(start = 8.dp),
                tint = MeeshyTheme.tokens.textPrimary,
                fill = MeeshyTheme.tokens.backgroundSecondary,
            )
        }
        FeedbackToastHost(toasts = toasts, modifier = Modifier.align(Alignment.BottomCenter).navigationBarsPadding())
        SnackbarHost(snackbar, modifier = Modifier.align(Alignment.BottomCenter).navigationBarsPadding())
    }

    if (confirmLeave) {
        AlertDialog(
            onDismissRequest = { confirmLeave = false },
            title = { Text(stringResource(R.string.community_detail_leave_confirm_title)) },
            text = { Text(stringResource(if (state.community?.leavingKeepsConversations == true) R.string.community_leave_confirm_keeps_conversations else R.string.community_detail_leave_confirm_message)) },
            confirmButton = {
                TextButton(onClick = {
                    confirmLeave = false
                    haptics.warning()
                    viewModel.leave()
                }) { Text(stringResource(R.string.community_detail_leave_button), color = MeeshyTheme.tokens.error) }
            },
            dismissButton = {
                TextButton(onClick = { confirmLeave = false }) { Text(stringResource(R.string.community_common_cancel)) }
            },
        )
    }
    if (showReport) {
        CommunityReportSheet(
            accent = remember(state.headerAccentHex) { hexColor(state.headerAccentHex ?: "6366F1") },
            onSubmit = { reason ->
                showReport = false
                haptics.medium()
                viewModel.report(reason, details = null)
            },
            onDismiss = { showReport = false },
        )
    }
    val sheet = navigation.addChannelSheet
    if (showAddChannel && sheet != null) {
        sheet(viewModel.communityId, { viewModel.reload() }, { showAddChannel = false })
    }
}

@Composable
private fun LoadedDetail(
    state: CommunityDetailUiState,
    community: Community,
    access: CommunityAccess,
    navigation: CommunityDetailNavigation,
    onTab: (CommunityDetailTab) -> Unit,
    onJoin: () -> Unit,
    onLeave: () -> Unit,
    onAddChannel: () -> Unit,
    onReport: () -> Unit,
    onLoadMoreChannels: () -> Unit,
    snackbar: SnackbarHostState,
) {
    val accentHex = state.headerAccentHex ?: DynamicColorGenerator.colorForName(community.name)
    val postsSlot = navigation.postsItems
    val posts = if (state.tab == CommunityDetailTab.FEED && access.canReadPosts && postsSlot != null) postsSlot(community.id, access.canPublishPosts, snackbar) else null
    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(bottom = 32.dp)) {
        item(key = "header", contentType = "header") { DetailHeader(community, accentHex, state.headerEmoji) }
        item(key = "stats", contentType = "stats") {
            val openMembers = navigation.onOpenMembers?.takeIf { access.statOpensMembers }
            StatsRow(community, openMembers?.let { open -> { open(community.id) } })
        }
        item(key = "actions", contentType = "actions") {
            ActionsSection(
                access = access,
                isJoining = state.isJoining,
                join = JoinFace(state.requiresJoinApproval, state.joinRequestPending, state.joinRefusal, state.joinDeclinedUntil, state.linkArrivalPaused),
                communityId = community.id,
                navigation = navigation,
                onJoin = onJoin,
                onLeave = onLeave,
                onAddChannel = onAddChannel,
            )
        }
        item(key = "tabs", contentType = "tabs") { TabPicker(state.tab, onTab) }
        when (state.tab) {
            CommunityDetailTab.CHANNELS -> channelsSection(state, access, onAddChannel, navigation.onOpenChannel, onLoadMoreChannels)
            CommunityDetailTab.FEED -> if (posts != null) posts() else item(key = "feed", contentType = "feed") {
                MeeshyEmptyState(
                    icon = MeeshyIcons.PhotoLibrary,
                    title = stringResource(R.string.community_detail_posts_empty_title),
                    subtitle = "",
                    modifier = Modifier.fillMaxWidth().height(220.dp),
                )
            }
        }
    }
    DetailTopBar(access = access, navigation = navigation, community = community, onLeave = onLeave, onReport = onReport)
}

@Composable
private fun DetailTopBar(
    access: CommunityAccess,
    navigation: CommunityDetailNavigation,
    community: Community,
    onLeave: () -> Unit,
    onReport: () -> Unit,
) {
    var menuOpen by remember { mutableStateOf(false) }
    val keepLink = rememberKernelLinkKeep(remember(community) { KernelLinkMark.of(community) })
    Row(
        Modifier.fillMaxWidth().statusBarsPadding().padding(horizontal = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        CommunityRoundButton(MeeshyIcons.Back, stringResource(R.string.community_back), navigation.onBack)
        Spacer(Modifier.weight(1f))
        if (access.showsHeaderMenu) {
            Box {
                CommunityRoundButton(MeeshyIcons.MoreHorizontal, stringResource(R.string.community_menu_more), { menuOpen = true })
                DropdownMenu(expanded = menuOpen, onDismissRequest = { menuOpen = false }) {
                    access.headerMenu(canKeep = keepLink != null).forEach { item ->
                        HeaderMenuEntry(item, navigation, community.id, keepLink, onLeave, onReport, close = { menuOpen = false })
                    }
                }
            }
        }
    }
}

@Composable
private fun HeaderMenuEntry(
    item: CommunityHeaderMenuItem,
    navigation: CommunityDetailNavigation,
    communityId: String,
    keepLink: (() -> Unit)?,
    onLeave: () -> Unit,
    onReport: () -> Unit,
    close: () -> Unit,
) {
    val error = MeeshyTheme.tokens.error
    when (item) {
        CommunityHeaderMenuItem.SETTINGS -> navigation.onOpenSettings?.let { openSettings ->
            DropdownMenuItem(
                text = { Text(stringResource(R.string.community_detail_menu_settings)) },
                leadingIcon = { Icon(MeeshyIcons.SettingsFilled, contentDescription = null) },
                onClick = {
                    close()
                    openSettings(communityId)
                },
            )
        }
        CommunityHeaderMenuItem.KEEP_IN_KERNEL -> DropdownMenuItem(
            text = { Text(stringResource(me.meeshy.ui.R.string.viewer_keep_in_kernel)) },
            leadingIcon = { Icon(MeeshyIcons.Lock, contentDescription = null) },
            onClick = {
                close()
                keepLink?.invoke()
            },
        )
        CommunityHeaderMenuItem.LEAVE -> DropdownMenuItem(
            text = { Text(stringResource(R.string.community_detail_menu_leave), color = error) },
            leadingIcon = { Icon(MeeshyIcons.SignOut, contentDescription = null, tint = error) },
            onClick = {
                close()
                onLeave()
            },
        )
        CommunityHeaderMenuItem.REPORT -> DropdownMenuItem(
            text = { Text(stringResource(R.string.community_report_menu), color = error) },
            leadingIcon = { Icon(MeeshyIcons.Report, contentDescription = null, tint = error) },
            onClick = {
                close()
                onReport()
            },
        )
    }
}

@Composable
private fun DetailHeader(community: Community, accentHex: String, emoji: String?) {
    val tokens = MeeshyTheme.tokens
    val accent = remember(accentHex) { hexColor(accentHex) }
    val bite = entityBannerAvatarOverlap(DetailAvatar)
    Column {
        Box {
            CommunityBanner(community.banner, accentHex, Modifier.fillMaxWidth().entityBanner(EntityBannerSurface.CARD))
            Box(
                Modifier.matchParentSize().background(
                    androidx.compose.ui.graphics.Brush.verticalGradient(listOf(Color.Transparent, Color.Black.copy(alpha = 0.3f))),
                ),
            )
            emoji?.let { CommunityEmojiMark(it, Modifier.align(Alignment.TopEnd)) }
            MeeshyAvatar(
                name = community.name,
                size = DetailAvatar,
                containerColor = accent,
                imageUrl = community.avatar,
                modifier = Modifier
                    .align(Alignment.BottomStart)
                    .padding(start = 16.dp)
                    .offset(y = bite)
                    .avatarCutout(1.5.dp, tokens.backgroundPrimary),
            )
        }
        Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp).padding(top = bite + 8.dp, bottom = 16.dp), verticalAlignment = Alignment.Top) {
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                Text(community.name, style = MaterialTheme.typography.headlineSmall.copy(fontWeight = FontWeight.Bold), color = tokens.textPrimary)
                community.description?.takeIf { it.isNotBlank() }?.let {
                    Text(it, style = MaterialTheme.typography.bodyMedium, color = tokens.textSecondary, maxLines = 2, overflow = TextOverflow.Ellipsis)
                }
            }
            Spacer(Modifier.width(8.dp))
            Row(
                Modifier.clip(CircleShape).background(tokens.backgroundSecondary).padding(horizontal = 12.dp, vertical = 4.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(4.dp),
            ) {
                Icon(if (community.isPrivate) MeeshyIcons.LockFilled else MeeshyIcons.Public, null, tint = tokens.textMuted, modifier = Modifier.size(11.dp))
                Text(
                    stringResource(if (community.isPrivate) R.string.community_privacy_private else R.string.community_privacy_public),
                    color = tokens.textMuted,
                    fontSize = 12.sp,
                    fontWeight = FontWeight.Medium,
                )
            }
        }
    }
}

/** L'emoji choisi pour la communauté, en coin de bannière (iOS `CommunityEmojiMark`) : décoratif, le nom est lu à côté. */
@Composable
private fun CommunityEmojiMark(emoji: String, modifier: Modifier = Modifier) {
    Text(
        emoji,
        fontSize = 44.sp,
        modifier = modifier
            .padding(end = 14.dp, top = 12.dp)
            .clearAndSetSemantics {}
            .graphicsLayer {
                rotationZ = -8f
                translationX = 8.dp.toPx()
                translationY = 6.dp.toPx()
                alpha = 0.85f
            },
    )
}

@Composable
private fun StatsRow(community: Community, onOpenMembers: (() -> Unit)?) {
    val tokens = MeeshyTheme.tokens
    Column(
        Modifier
            .padding(horizontal = 16.dp)
            .fillMaxWidth()
            .clip(RoundedCornerShape(12.dp))
            .background(tokens.backgroundSecondary.copy(alpha = 0.5f))
            .padding(vertical = 12.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            StatItem(Modifier.weight(1f), community.memberCount, stringResource(R.string.community_detail_stats_members), MeeshyIcons.GroupFilled, onOpenMembers)
            Box(Modifier.width(1.dp).height(30.dp).background(tokens.hairline))
            StatItem(Modifier.weight(1f), community.conversationCount, stringResource(R.string.community_detail_stats_channels), MeeshyIcons.Chat)
        }
        community.onlineLine?.let { OnlineLine(it) }
    }
}

/** « N en ligne » derrière un point de la couleur de marque (iOS `onlineLine`) : un agrégat, jamais qui (#18014). */
@Composable
private fun OnlineLine(count: Int) {
    val label = stringResource(R.string.community_online, count)
    Row(
        Modifier.semantics(mergeDescendants = true) { contentDescription = label },
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        Box(Modifier.size(8.dp).clip(CircleShape).background(MeeshyPalette.Indigo500))
        Text(label, fontSize = 13.sp, fontWeight = FontWeight.Medium, color = MeeshyTheme.tokens.textSecondary)
    }
}

@Composable
private fun StatItem(modifier: Modifier, value: Int, label: String, icon: ImageVector, onClick: (() -> Unit)? = null) {
    val tokens = MeeshyTheme.tokens
    val haptics = rememberMeeshyHaptics()
    val entry = if (onClick == null) modifier else modifier
        .clip(RoundedCornerShape(10.dp))
        .clickable(role = Role.Button, onClickLabel = label) { haptics.light(); onClick() }
        .semantics(mergeDescendants = true) {}
    Column(entry, horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
            Icon(icon, null, tint = MeeshyPalette.Indigo500, modifier = Modifier.size(14.dp))
            Text(value.toString(), fontWeight = FontWeight.Bold, fontSize = 18.sp, color = tokens.textPrimary)
        }
        Text(label, fontSize = 12.sp, fontWeight = FontWeight.Medium, color = tokens.textSecondary)
    }
}

@Composable
private fun ActionsSection(
    access: CommunityAccess,
    isJoining: Boolean,
    join: JoinFace,
    communityId: String,
    navigation: CommunityDetailNavigation,
    onJoin: () -> Unit,
    onLeave: () -> Unit,
    onAddChannel: () -> Unit,
) {
    val haptics = rememberMeeshyHaptics()
    val actions = remember(access) {
        access.detailActions.filter { action ->
            when (action) {
                CommunityDetailAction.INVITE -> navigation.onInvite != null
                CommunityDetailAction.CHANNEL -> navigation.addChannelSheet != null
                CommunityDetailAction.SETTINGS -> navigation.onOpenSettings != null
                CommunityDetailAction.JOIN -> true
            }
        }
    }
    Column(Modifier.padding(horizontal = 16.dp, vertical = 16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            actions.forEach { action ->
                if (action == CommunityDetailAction.JOIN && join.declined) {
                    JoinStatusTile(MeeshyIcons.Block, stringResource(R.string.community_join_declined), Modifier.weight(1f))
                    return@forEach
                }
                if (action == CommunityDetailAction.JOIN && join.pending) {
                    JoinStatusTile(MeeshyIcons.Schedule, stringResource(R.string.community_join_requested), Modifier.weight(1f))
                    return@forEach
                }
                val (icon, label) = if (action == CommunityDetailAction.JOIN) join.face() else action.face()
                ActionButton(
                    icon = icon,
                    label = label,
                    enabled = !(action == CommunityDetailAction.JOIN && isJoining),
                    modifier = Modifier.weight(1f),
                    onClick = {
                        haptics.light()
                        when (action) {
                            CommunityDetailAction.INVITE -> navigation.onInvite?.invoke(communityId)
                            CommunityDetailAction.CHANNEL -> onAddChannel()
                            CommunityDetailAction.SETTINGS -> navigation.onOpenSettings?.invoke(communityId)
                            CommunityDetailAction.JOIN -> onJoin()
                        }
                    },
                )
            }
        }
        if (access.canJoin) join.notice()?.let { (text, isRefusal) -> JoinNotice(text, isRefusal) }
        if (access.canLeave) {
            val error = MeeshyTheme.tokens.error
            Row(
                Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(10.dp))
                    .background(error.copy(alpha = 0.1f))
                    .pressableScale(onClick = onLeave, pressedScale = 0.97f)
                    .padding(vertical = 10.dp),
                horizontalArrangement = Arrangement.Center,
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Icon(MeeshyIcons.SignOut, null, tint = error, modifier = Modifier.size(18.dp))
                Spacer(Modifier.width(6.dp))
                Text(stringResource(R.string.community_detail_leave_label), color = error, fontWeight = FontWeight.Medium, fontSize = 14.sp)
            }
        }
    }
}

@Composable
private fun CommunityDetailAction.face(): Pair<ImageVector, String> = when (this) {
    CommunityDetailAction.INVITE -> MeeshyIcons.PersonAdd to stringResource(R.string.community_detail_action_invite)
    CommunityDetailAction.CHANNEL -> MeeshyIcons.ForumFilled to stringResource(R.string.community_detail_action_channel)
    CommunityDetailAction.SETTINGS -> MeeshyIcons.SettingsFilled to stringResource(R.string.community_detail_action_settings)
    CommunityDetailAction.JOIN -> MeeshyIcons.SignIn to stringResource(R.string.community_detail_action_join)
}

/** Ce que le détail dit de l'entrée quand la communauté la valide (#19870, miroir `joinAction` iOS). */
@Immutable
private data class JoinFace(
    val asks: Boolean,
    val pending: Boolean,
    val refusal: CommunityJoinRefusal?,
    val declinedUntil: Instant? = null,
    /** Arrivé par un lien qu'un intendant a mis en pause (#20332) : dit avant le geste. */
    val linkArrivalPaused: Boolean = false,
) {
    /** La pause servie à qui arrive par le lien, ou le 403 `COMMUNITY_LINK_PAUSED` reçu au geste. */
    val linkPaused: Boolean get() = linkArrivalPaused || refusal == CommunityJoinRefusal.LINK_PAUSED

    /** Refusée : la date servie, ou le 403 `COMMUNITY_JOIN_COOLDOWN` le temps que le détail relu la serve. */
    val declined: Boolean get() = declinedUntil != null || refusal == CommunityJoinRefusal.COOLDOWN
}

@Composable
private fun JoinFace.face(): Pair<ImageVector, String> =
    if (asks) MeeshyIcons.HelpOutline to stringResource(R.string.community_join_request) else CommunityDetailAction.JOIN.face()

@Composable
private fun JoinFace.notice(): Pair<String, Boolean>? = when {
    declinedUntil != null ->
        stringResource(R.string.community_join_declined_until, ShareLinkDateFormat.dayAndTime(declinedUntil.toEpochMilli())) to true
    pending -> stringResource(R.string.community_join_requested_waiting) to false
    linkPaused -> stringResource(R.string.community_join_link_paused) to true
    else -> null
}

/** La demande envoyée ou refusée est un STATUT, pas un bouton : rien à toucher tant qu'on attend. */
@Composable
private fun JoinStatusTile(icon: ImageVector, label: String, modifier: Modifier) {
    val tokens = MeeshyTheme.tokens
    Column(
        modifier
            .clip(RoundedCornerShape(12.dp))
            .background(tokens.backgroundSecondary.copy(alpha = 0.5f))
            .semantics(mergeDescendants = true) { contentDescription = label }
            .padding(vertical = 12.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        Icon(icon, null, tint = tokens.textSecondary, modifier = Modifier.size(22.dp))
        Text(label, fontSize = 12.sp, fontWeight = FontWeight.Medium, color = tokens.textSecondary, maxLines = 1, overflow = TextOverflow.Ellipsis)
    }
}

@Composable
private fun JoinNotice(text: String, isRefusal: Boolean) {
    val tokens = MeeshyTheme.tokens
    Text(
        text,
        modifier = Modifier.fillMaxWidth(),
        fontSize = 13.sp,
        color = if (isRefusal) tokens.error else tokens.textSecondary,
        textAlign = TextAlign.Center,
    )
}

@Composable
private fun ActionButton(icon: ImageVector, label: String, enabled: Boolean, onClick: () -> Unit, modifier: Modifier = Modifier) {
    val tokens = MeeshyTheme.tokens
    Column(
        modifier
            .clip(RoundedCornerShape(12.dp))
            .background(tokens.backgroundSecondary.copy(alpha = 0.5f))
            .pressableScale(onClick = onClick, enabled = enabled)
            .padding(vertical = 12.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        Icon(icon, null, tint = if (enabled) MeeshyPalette.Indigo500 else tokens.textMuted, modifier = Modifier.size(22.dp))
        Text(label, fontSize = 12.sp, fontWeight = FontWeight.Medium, color = tokens.textSecondary, maxLines = 1, overflow = TextOverflow.Ellipsis)
    }
}

@Composable
private fun TabPicker(tab: CommunityDetailTab, onTab: (CommunityDetailTab) -> Unit) {
    val tabs = CommunityDetailTab.entries
    SingleChoiceSegmentedButtonRow(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp)) {
        tabs.forEachIndexed { index, entry ->
            SegmentedButton(
                selected = tab == entry,
                onClick = { onTab(entry) },
                shape = SegmentedButtonDefaults.itemShape(index, tabs.size),
            ) {
                Text(
                    stringResource(
                        if (entry == CommunityDetailTab.CHANNELS) R.string.community_detail_tab_channels else R.string.community_detail_tab_feed,
                    ),
                )
            }
        }
    }
}

private fun androidx.compose.foundation.lazy.LazyListScope.channelsSection(
    state: CommunityDetailUiState,
    access: CommunityAccess,
    onAddChannel: () -> Unit,
    onOpenChannel: (String) -> Unit,
    onLoadMoreChannels: () -> Unit,
) {
    if (state.channels.isEmpty()) {
        item(key = "channels-empty", contentType = "empty") {
            val canAdd = access.canAddChannel
            MeeshyEmptyState(
                icon = MeeshyIcons.Chat,
                title = stringResource(R.string.community_detail_channels_empty_title),
                subtitle = "",
                actionLabel = if (canAdd) stringResource(R.string.community_detail_channels_empty_action) else null,
                onAction = if (canAdd) onAddChannel else null,
                modifier = Modifier.fillMaxWidth().height(220.dp),
            )
        }
        return
    }
    items(state.channels, key = { "channel-${it.id}" }, contentType = { "channel" }) { channel ->
        ChannelRow(channel, onClick = { onOpenChannel(channel.id) }, modifier = Modifier.animateItem())
    }
    if (state.hasMoreChannels) {
        item(key = "channels-more", contentType = "more") {
            LaunchedEffect(state.channels.size) { onLoadMoreChannels() }
            Box(Modifier.fillMaxWidth().padding(vertical = 16.dp), contentAlignment = Alignment.Center) {
                CircularProgressIndicator(Modifier.size(20.dp), strokeWidth = 2.dp, color = MeeshyTheme.tokens.textSecondary)
            }
        }
    }
}

/** L'empreinte du pictogramme d'un canal, sur laquelle se pose aussi 👀. */
private val ChannelGlyph = 40.dp

@Composable
private fun ChannelRow(channel: CommunityChannelRow, onClick: () -> Unit, modifier: Modifier = Modifier) {
    val tokens = MeeshyTheme.tokens
    val title = channel.title ?: stringResource(R.string.community_detail_channel_fallback_name)
    val peekers = rememberConversationPeekers(channel.id)
    val spoken = listOfNotNull(title, conversationPeekSpoken(peekers)).joinToString(", ")
    Row(
        modifier
            .fillMaxWidth()
            .pressableScale(onClick = onClick, pressedScale = 0.98f)
            .padding(horizontal = 16.dp, vertical = 10.dp)
            .semantics(mergeDescendants = true) { contentDescription = spoken },
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Box {
            Box(
                Modifier.size(ChannelGlyph).clip(RoundedCornerShape(10.dp)).background(MeeshyPalette.Indigo500.copy(alpha = 0.1f)),
                contentAlignment = Alignment.Center,
            ) { Icon(MeeshyIcons.Tag, null, tint = MeeshyPalette.Indigo500, modifier = Modifier.size(20.dp)) }
            ConversationPeekOverlay(peeked = peekers.isNotEmpty(), footprint = ChannelGlyph)
        }
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(title, fontWeight = FontWeight.SemiBold, fontSize = 16.sp, color = tokens.textPrimary, maxLines = 1, overflow = TextOverflow.Ellipsis)
            channel.description?.let {
                Text(it, fontSize = 13.sp, color = tokens.textSecondary, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
        }
        channel.memberCount?.let { Text(it.toString(), fontSize = 12.sp, fontWeight = FontWeight.Medium, color = tokens.textMuted) }
    }
}

@Composable
private fun DetailSkeleton() {
    Column(Modifier.fillMaxSize()) {
        MeeshySkeletonBox(Modifier.fillMaxWidth().entityBanner(EntityBannerSurface.CARD), RoundedCornerShape(0.dp))
        Spacer(Modifier.height(entityBannerAvatarOverlap(DetailAvatar) + 16.dp))
        Column(Modifier.padding(horizontal = 16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            MeeshySkeletonBox(Modifier.width(180.dp).height(24.dp))
            MeeshySkeletonBox(Modifier.fillMaxWidth().height(14.dp))
            Spacer(Modifier.height(8.dp))
            MeeshySkeletonBox(Modifier.fillMaxWidth().height(64.dp), RoundedCornerShape(12.dp))
        }
    }
}

/** La cause dite, jamais le message du serveur ; « Réessayer » là où réessayer peut aboutir, sinon le retour (iOS `CommunityLoadFailure`). */
@Composable
private fun LoadFailureState(failure: CommunityLoadFailure, onRetry: () -> Unit, onBack: () -> Unit) {
    val (icon, title, body) = when (failure) {
        CommunityLoadFailure.REFUSED -> Triple(MeeshyIcons.Groups, R.string.community_load_refused_title, R.string.community_load_refused_body)
        CommunityLoadFailure.NETWORK -> Triple(MeeshyIcons.WifiProblem, R.string.community_load_network_title, null)
        CommunityLoadFailure.SERVER -> Triple(MeeshyIcons.WarningFilled, R.string.community_load_server_title, null)
    }
    MeeshyEmptyState(
        icon = icon,
        title = stringResource(title),
        subtitle = body?.let { stringResource(it) }.orEmpty(),
        actionLabel = stringResource(if (failure.offersRetry) R.string.community_common_retry else R.string.community_load_refused_back),
        onAction = if (failure.offersRetry) onRetry else onBack,
    )
}
