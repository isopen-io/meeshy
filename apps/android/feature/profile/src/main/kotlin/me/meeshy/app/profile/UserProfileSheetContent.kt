package me.meeshy.app.profile

import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.ContentTransform
import androidx.compose.animation.core.snap
import androidx.compose.animation.core.spring
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInHorizontally
import androidx.compose.animation.slideOutHorizontally
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.asPaddingValues
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.State
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.launch
import me.meeshy.sdk.model.MeeshyUser
import me.meeshy.sdk.model.appearance.AppearanceCatalog
import me.meeshy.sdk.model.profile.InCommonDigest
import me.meeshy.sdk.model.profile.InCommonMediaKind
import me.meeshy.sdk.model.profile.ProfileActionPlan
import me.meeshy.sdk.model.profile.ProfileFace
import me.meeshy.sdk.model.profile.ProfileFaceRule
import me.meeshy.sdk.model.profile.ProfileHeaderMetrics
import me.meeshy.sdk.model.profile.ProfileLayout
import me.meeshy.sdk.model.profile.ProfileSheetUser
import me.meeshy.sdk.model.profile.ProfileTab
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.profile.ProfileFullscreenImage
import me.meeshy.ui.profile.ProfileFullscreenImageViewer
import me.meeshy.ui.component.kit.MeeshyGlassTone
import me.meeshy.ui.component.kit.ProvideMeeshyGlassTone
import me.meeshy.ui.theme.MeeshyMotion
import me.meeshy.ui.layout.VisibleSpacedColumn
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.theme.MeeshyTheme

/** La présence se relit au rythme des fenêtres 60 s / 3 min / 5 min, sans attendre un événement. */
private const val PRESENCE_TICK_MS: Long = 30_000L

/**
 * La fiche peinte (cache ou réseau), en UN SEUL défilement (miroir de `collapsibleLayout` iOS) : le
 * grand en-tête repliable puis UNE des trois faces — la Vitrine (les onglets épinglés sous la barre compacte,
 * Détails par défaut), les Liens ou les Actions — que choisit le sélecteur au pied de la fiche ; la barre
 * compacte apparaît par-dessus avec la progression. La pilule de relation dit le cercle commun et ouvre « Notre
 * cercle ». Une personne que j'ai bloquée n'a ni faces ni onglets : l'en-tête grisé puis la carte « Débloquer ».
 */
@OptIn(ExperimentalFoundationApi::class)
@Composable
internal fun ProfileSheetLoadedContent(
    state: UserProfileSheetUiState,
    actionsState: ProfileActionsState,
    environment: ProfileSheetEnvironment,
    accent: Color,
    catalog: AppearanceCatalog?,
    isExpanded: Boolean,
    actions: ProfileActionCallbacks,
    sharedConversations: ProfileSharedConversationsState = ProfileSharedConversationsState(),
    inCommon: ProfileInCommonState = ProfileInCommonState(),
    onSelectInCommonFilter: (InCommonMediaKind) -> Unit = {},
) {
    val profile = state.profile ?: return
    val header = remember(profile) { ProfileHeaderBuilder.build(profile, System.currentTimeMillis()) }
    val details = remember(header, state.stats, state.isLoadingStats) {
        ProfileDetailsBuilder.build(header, state.stats, state.isLoadingStats)
    }
    val tabs = rememberProfileTabBarState(profile.id)
    val signsFlow = remember(profile.id, environment.liveSigns) {
        environment.liveSigns?.invoke(profile.id) ?: flowOf(ProfileLiveSigns.NONE)
    }
    val live by signsFlow.collectAsStateWithLifecycle(ProfileLiveSigns.NONE)
    val now by rememberPresenceClock()
    val plan = actionsState.plan?.takeIf { actionsState.userId == profile.id }
    val isBlockedByMe = plan?.layout == ProfileLayout.BLOCKED_BY_ME
    val isInteractionDisabled = isBlockedByMe || state.isBlockedByTarget
    val conversations = rememberConversationsTab(
        state = state,
        plan = plan,
        isInteractionDisabled = isInteractionDisabled,
        sharedConversations = sharedConversations.takeIf { it.userId == profile.id },
        inCommon = inCommon.takeIf { it.userId == profile.id },
    )
    val signs = ProfileHeaderSigns.of(live, profile, isBlockedByMe, state.isBlockedByTarget, now)
    val showsTabs = plan?.showsTabs ?: true
    val faces = ProfileFaceRule.offered(state.isSelf, plan)
    var savedFace by rememberSaveable(profile.id) { mutableStateOf(ProfileFace.DEFAULT.name) }
    val face = ProfileFaceRule.shown(ProfileFace.restored(savedFace), faces)
    var circleOpen by rememberSaveable(profile.id) { mutableStateOf(false) }
    var shareOpen by rememberSaveable(profile.id) { mutableStateOf(false) }
    val showsCircleDetail = face == ProfileFace.ACTIONS || circleOpen
    LaunchedEffect(profile.id, actionsState.userId, showsCircleDetail) {
        if (showsCircleDetail && actionsState.userId == profile.id) actions.onActionsShown()
    }
    val circle = actionsState.circle?.takeIf { actionsState.userId == profile.id }
    val share = remember(profile) { ProfileShareBuilder.build(profile) }
    val reduceMotion = LocalReduceMotion.current
    val postsEmit: (LazyListScope.() -> Unit)? =
        if (showsTabs && face == ProfileFace.VITRINE && tabs.selected == ProfileTab.POSTS) environment.postsItems?.invoke(profile.id, state.isSelf) else null

    val listState = rememberLazyListState()
    val density = LocalDensity.current
    val progress by remember(listState, density) {
        derivedStateOf {
            val offsetDp = with(density) { listState.firstVisibleItemScrollOffset.toDp().value }
            ProfileHeaderMetrics.progress(-ProfileHeaderMetrics.scrolledDp(listState.firstVisibleItemIndex, offsetDp))
        }
    }
    val statusBarTop = WindowInsets.statusBars.asPaddingValues().calculateTopPadding()
    val scope = rememberCoroutineScope()
    var fullscreen by remember { mutableStateOf<ProfileFullscreenImage?>(null) }
    var moodOpen by remember { mutableStateOf(false) }
    val openMood: () -> Unit = { moodOpen = signs.moodEmoji != null }

    Box(Modifier.fillMaxWidth()) {
        LazyColumn(
            state = listState,
            modifier = Modifier.fillMaxWidth(),
            contentPadding = PaddingValues(
                bottom = MeeshySpacing.xxxl + MeeshySpacing.sm + if (faces.isEmpty()) 0.dp else PROFILE_FACE_BAR_CLEARANCE,
            ),
        ) {
            item(key = "header", contentType = "header") {
                ProfileCollapsibleHeader(
                    profile = profile,
                    header = header,
                    catalog = catalog,
                    accent = accent,
                    accentHex = state.accentHex,
                    progress = progress,
                    signs = signs,
                    onOpenImage = { fullscreen = it },
                    onViewStory = { environment.onViewStory?.invoke(profile.id) },
                    onMoodTap = openMood,
                )
            }
            if (showsTabs && face != ProfileFace.VITRINE) {
                item(key = "face-${face.name}", contentType = "face") {
                    Column(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(horizontal = MeeshySpacing.xl)
                            .padding(top = MeeshySpacing.lg),
                    ) {
                        ProfileOtherFace(
                            face = face,
                            plan = plan,
                            profile = profile,
                            displayName = header.displayName,
                            circle = circle,
                            toolLevel = actionsState.toolLevel.takeIf { actionsState.userId == profile.id },
                            receptions = actionsState.receptionsOnProfile.takeIf { actionsState.userId == profile.id && it.isNotEmpty() }
                                ?.let { ProfileReceptionBlocks(profile.id, it) },
                            isOpeningConversation = actionsState.isOpeningConversation,
                            actions = actions,
                            share = share,
                            onOpenCircle = { circleOpen = true },
                            onOpenShare = { shareOpen = true },
                        )
                    }
                }
            } else if (showsTabs) {
                if (circle != null && faces.isNotEmpty()) {
                    item(key = "relation", contentType = "relation") {
                        Row(Modifier.fillMaxWidth().padding(horizontal = MeeshySpacing.xl).padding(top = MeeshySpacing.md)) {
                            ProfileRelationPill(level = circle.level, onClick = { circleOpen = true })
                        }
                    }
                }
                stickyHeader(key = "tabs", contentType = "tabs") {
                    val statusInset = if (isExpanded) statusBarTop else 0.dp
                    ProfileTabBar(
                        selected = tabs.selected,
                        accent = accent,
                        onSelect = { tabs.select(it) },
                        topInset = ProfileHeaderMetrics.tabBarTopInsetDp(progress).dp + statusInset * progress.coerceIn(0f, 1f),
                    )
                }
                if (postsEmit != null) {
                    postsEmit.invoke(this)
                    return@LazyColumn
                }
                item(key = "tab-content", contentType = "tab-content") {
                    // La fiche se pose sur le THÈME, comme `ProfileView` iOS (#19925) : sans ce ton, le kit prend celui du
                    // verre sombre des médias, et ses disques virent au gris sous une encre claire (#22558).
                    ProvideMeeshyGlassTone(MeeshyGlassTone.Theme) {
                        VisibleSpacedColumn(
                            space = MeeshySpacing.lg,
                            modifier = Modifier
                                .fillMaxWidth()
                                .padding(horizontal = MeeshySpacing.xl)
                                .padding(top = MeeshySpacing.lg),
                        ) {
                            // La Vitrine ne lit que les épisodes en direct de la personne (batterie, injoignable) ; ses
                            // interrupteurs de partage vivent sur la face Actions, comme sur iOS (#21930).
                            if (!state.isSelf) {
                                ProfilePersonTools.VITRINE.forEach { tool ->
                                    ProfilePersonToolSection(tool = tool, userId = profile.id, name = header.displayName)
                                }
                            }
                            AnimatedContent(
                                targetState = tabs.selected,
                                transitionSpec = { profileTabTransition(initialState, targetState, reduceMotion) },
                                label = "profile-tab-content",
                            ) { tab ->
                                Column(verticalArrangement = Arrangement.spacedBy(MeeshySpacing.lg)) {
                                    ProfileSheetTabContent(
                                        tab = tab,
                                        profile = profile,
                                        details = details,
                                        accent = accent,
                                        environment = environment,
                                        conversations = conversations,
                                    )
                                }
                            }
                        }
                    }
                }
                if (tabs.selected == ProfileTab.CONVERSATIONS) {
                    conversationsTabItems(
                        model = conversations,
                        isOpeningConversation = actionsState.isOpeningConversation,
                        onOpenConversation = environment.onOpenConversation,
                        onSendMessage = actions.onSendMessage,
                        accentHex = state.accentHex,
                        onSelectInCommonFilter = onSelectInCommonFilter,
                        onOpenImage = { url -> fullscreen = ProfileFullscreenImage.opening(url, header.displayName) },
                    )
                }
            } else {
                item(key = "blocked", contentType = "blocked") {
                    Column(Modifier.fillMaxWidth().padding(horizontal = MeeshySpacing.xl).padding(top = MeeshySpacing.lg)) {
                        plan?.let { ProfileActionsSection(it, header.displayName, actionsState.isOpeningConversation, actions) }
                    }
                }
            }
        }
        ProfileCompactBar(
            progress = progress,
            displayName = header.displayName,
            handle = header.handle,
            avatarUrl = profile.avatar,
            accent = accent,
            presence = signs.presence,
            moodEmoji = signs.moodEmoji,
            insetForStatusBar = isExpanded,
            onTap = { scope.launch { listState.animateScrollToItem(0) } },
            onMoodTap = openMood,
            modifier = Modifier.align(Alignment.TopStart),
        )
        if (faces.isNotEmpty()) {
            ProfileFaceBar(
                faces = faces,
                selected = face,
                onSelect = { savedFace = it.name },
                modifier = Modifier
                    .align(Alignment.BottomCenter)
                    .navigationBarsPadding()
                    .padding(horizontal = MeeshySpacing.xl, vertical = MeeshySpacing.md),
            )
        }
    }
    if (circleOpen && circle != null) {
        OurCircleSheet(
            circle = circle,
            displayName = header.displayName,
            actions = actions,
            allowPromote = plan?.connectionActions.isNullOrEmpty(),
            onDismiss = { circleOpen = false },
        )
    }
    if (shareOpen && share != null) ProfileShareSheet(share = share, onDismiss = { shareOpen = false })
    fullscreen?.let { image -> ProfileFullscreenImageViewer(image = image, onDismiss = { fullscreen = null }) }
    val mood = signs.moodEmoji
    if (moodOpen && mood != null) ProfileMoodBubble(emoji = mood, text = live.moodText, onDismiss = { moodOpen = false })
}

/** Le contenu glisse vers l'onglet choisi (ressort 0,3 / 0,8 d'iOS) ; un simple fondu sec sous « Réduire les animations ». */
private fun profileTabTransition(from: ProfileTab, to: ProfileTab, reduceMotion: Boolean): ContentTransform {
    if (reduceMotion) return fadeIn(snap()) togetherWith fadeOut(snap())
    val direction = if (to.ordinal >= from.ordinal) 1 else -1
    val slide = spring<IntOffset>(dampingRatio = 0.8f, stiffness = MeeshyMotion.stiffnessForResponse(0.3f))
    val fade = spring<Float>(dampingRatio = 0.8f, stiffness = MeeshyMotion.stiffnessForResponse(0.3f))
    return (fadeIn(fade) + slideInHorizontally(slide) { it / 6 * direction }) togetherWith
        (fadeOut(fade) + slideOutHorizontally(slide) { -it / 6 * direction })
}

/** L'horloge de présence : l'instant courant, relu toutes les [PRESENCE_TICK_MS]. */
@Composable
private fun rememberPresenceClock(): State<Long> = produceState(System.currentTimeMillis()) {
    while (true) {
        delay(PRESENCE_TICK_MS)
        value = System.currentTimeMillis()
    }
}

/** Le contenu de l'onglet choisi (miroir de `tabContent` iOS) ; les rangées de Conversations sont émises à part. */
@Composable
private fun ProfileSheetTabContent(
    tab: ProfileTab,
    profile: MeeshyUser,
    details: ProfileDetailsPresentation,
    accent: Color,
    environment: ProfileSheetEnvironment,
    conversations: ProfileConversationsTabModel,
) {
    when (tab) {
        ProfileTab.POSTS -> environment.postsContent?.invoke(profile.id)
            ?: ProfilePostsRow(onClick = { environment.onViewPosts(profile.id) })
        ProfileTab.CONVERSATIONS -> conversations.digest?.let { ProfileInCommonHeader(it) }
        ProfileTab.DETAILS -> ProfileDetailsTab(details = details, accent = accent)
    }
}

/** L'onglet Conversations, résolu UNE fois pour son en-tête animé et pour ses éléments paresseux. */
@Immutable
private class ProfileConversationsTabModel(
    val rows: List<SharedConversationRow>,
    val view: ProfileConversationsView,
    val digest: InCommonDigest?,
    val served: ProfileInCommonState?,
)

@Composable
private fun rememberConversationsTab(
    state: UserProfileSheetUiState,
    plan: ProfileActionPlan?,
    isInteractionDisabled: Boolean,
    sharedConversations: ProfileSharedConversationsState?,
    inCommon: ProfileInCommonState?,
): ProfileConversationsTabModel {
    val rows = sharedConversations?.rows.orEmpty()
    val served = inCommon?.takeIf { !state.isSelf && !isInteractionDisabled }
    val digest = remember(rows.size, served?.inCommon) {
        served?.let { InCommonDigest.resolve(conversations = rows.size, inCommon = it.inCommon) }
    }
    val view = ProfileConversationsView.of(
        hasRows = rows.isNotEmpty(),
        interactionsDisabled = isInteractionDisabled,
        canMessage = !state.isSelf && plan?.canMessage == true,
        isNothingInCommon = digest?.isNothingInCommon == true && sharedConversations?.isLoaded == true,
    )
    return ProfileConversationsTabModel(rows = rows, view = view, digest = digest, served = served)
}

/** Les rangées de l'onglet Conversations puis ce que l'on partage d'autre, chacun dans le défilement de la fiche. */
private fun LazyListScope.conversationsTabItems(
    model: ProfileConversationsTabModel,
    isOpeningConversation: Boolean,
    onOpenConversation: (String) -> Unit,
    onSendMessage: () -> Unit,
    accentHex: String,
    onSelectInCommonFilter: (InCommonMediaKind) -> Unit,
    onOpenImage: (String) -> Unit,
) {
    if (model.digest != null) {
        item(key = "conversations-gap", contentType = "gap") { Spacer(Modifier.height(MeeshySpacing.lg)) }
    }
    profileConversationsTab(
        view = model.view,
        rows = model.rows,
        isOpeningConversation = isOpeningConversation,
        onOpen = onOpenConversation,
        onSendMessage = onSendMessage,
        horizontalPadding = MeeshySpacing.xl,
    )
    val served = model.served ?: return
    val digest = model.digest ?: return
    item(key = "in-common-parts", contentType = "in-common-parts") {
        ProvideMeeshyGlassTone(MeeshyGlassTone.Theme) {
            val shownFilter = served.shownFilter(digest)
            Column(Modifier.fillMaxWidth().padding(horizontal = MeeshySpacing.xl).padding(top = MeeshySpacing.lg)) {
                ProfileInCommonParts(
                    digest = digest,
                    shownFilter = shownFilter,
                    shownMedia = shownFilter?.let { served.media(it, digest) }.orEmpty(),
                    accentHex = accentHex,
                    onSelectFilter = onSelectInCommonFilter,
                    onOpenImage = onOpenImage,
                    onOpenConversation = onOpenConversation,
                )
            }
        }
    }
}

/** Ce que la surface d'origine savait de la personne, quand aucun profil n'a pu être peint. */
@Composable
internal fun ProfileSheetIdentity(user: ProfileSheetUser) {
    Text(
        text = user.resolvedDisplayName,
        style = MaterialTheme.typography.headlineSmall,
        fontWeight = FontWeight.Bold,
    )
    user.username.takeIf { it.isNotBlank() && it != user.resolvedDisplayName }?.let { username ->
        Text(
            text = "@$username",
            style = MaterialTheme.typography.bodyMedium,
            color = MeeshyTheme.tokens.textSecondary,
        )
    }
}
