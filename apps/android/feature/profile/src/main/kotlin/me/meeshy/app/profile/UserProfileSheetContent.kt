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
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.asPaddingValues
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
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
import me.meeshy.sdk.model.profile.ProfileActionPlan
import me.meeshy.sdk.model.profile.ProfileFace
import me.meeshy.sdk.model.profile.ProfileFaceRule
import me.meeshy.sdk.model.profile.ProfileHeaderMetrics
import me.meeshy.sdk.model.profile.ProfileLayout
import me.meeshy.sdk.model.profile.ProfileSheetUser
import me.meeshy.sdk.model.profile.ProfileTab
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.component.battery.BatteryPersonSection
import me.meeshy.ui.component.battery.BatteryPersonSurface
import me.meeshy.ui.component.fall.FallPersonSection
import me.meeshy.ui.component.fall.FallPersonSurface
import me.meeshy.ui.component.inactivity.InactivityPersonSection
import me.meeshy.ui.component.inactivity.InactivityPersonSurface
import me.meeshy.ui.component.localtime.LocalTimePersonLine
import me.meeshy.ui.component.phonecall.PhoneCallPersonSection
import me.meeshy.ui.component.phonecall.PhoneCallPersonSurface
import me.meeshy.ui.component.phonereachability.PhoneReachabilityPersonSection
import me.meeshy.ui.component.phonereachability.PhoneReachabilityPersonSurface
import me.meeshy.ui.component.sleep.SleepPersonSection
import me.meeshy.ui.component.sleep.SleepPersonSurface
import me.meeshy.ui.component.motion.MotionPersonSection
import me.meeshy.ui.component.motion.MotionPersonSurface
import me.meeshy.ui.component.blooddistance.BloodDistancePersonLine
import me.meeshy.ui.component.unwell.UnwellPersonSection
import me.meeshy.ui.component.callavailability.CallAvailabilityPersonSection
import me.meeshy.ui.component.callavailability.CallAvailabilityPersonSurface
import me.meeshy.ui.component.unwell.UnwellPersonSurface
import me.meeshy.ui.component.dailyactivity.DailyActivityPersonSection
import me.meeshy.ui.component.dailyactivity.DailyActivityPersonSurface
import me.meeshy.ui.profile.ProfileFullscreenImage
import me.meeshy.ui.profile.ProfileFullscreenImageViewer
import me.meeshy.ui.theme.MeeshyMotion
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
    val signs = ProfileHeaderSigns.of(live, profile, isBlockedByMe, state.isBlockedByTarget, now)
    val showsTabs = plan?.showsTabs ?: true
    val faces = ProfileFaceRule.offered(state.isSelf, plan)
    var savedFace by rememberSaveable(profile.id) { mutableStateOf(ProfileFace.DEFAULT.name) }
    val face = ProfileFaceRule.shown(ProfileFace.restored(savedFace), faces)
    var circleOpen by rememberSaveable(profile.id) { mutableStateOf(false) }
    var shareOpen by rememberSaveable(profile.id) { mutableStateOf(false) }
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
                    Column(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(horizontal = MeeshySpacing.xl)
                            .padding(top = MeeshySpacing.lg),
                        verticalArrangement = Arrangement.spacedBy(MeeshySpacing.lg),
                    ) {
                        // L'épisode de la personne se lit aussi sur la Vitrine (planche « Avec Léo ») : la batterie (#14147)
                        // et le téléphone injoignable (#18737), chacun muet hors épisode et hors lien qui l'ouvre.
                        if (!state.isSelf) {
                            BatteryPersonSection(
                                userId = profile.id,
                                name = header.displayName,
                                surface = BatteryPersonSurface.PROFILE,
                            )
                            PhoneReachabilityPersonSection(
                                userId = profile.id,
                                name = header.displayName,
                                surface = PhoneReachabilityPersonSurface.PROFILE,
                            )
                            // La chute détectée (#18748) : son épisode, et le partage avec un Sang.
                            FallPersonSection(
                                userId = profile.id,
                                name = header.displayName,
                                surface = FallPersonSurface.PROFILE,
                            )
                            // La vérification d'inactivité (#18738) : son alerte, et le partage avec un Sang.
                            InactivityPersonSection(
                                userId = profile.id,
                                name = header.displayName,
                                surface = InactivityPersonSurface.PROFILE,
                            )
                            // En appel (#18753) : son état, et le partage avec un Sang.
                            PhoneCallPersonSection(
                                userId = profile.id,
                                name = header.displayName,
                                surface = PhoneCallPersonSurface.PROFILE,
                            )
                            // Son heure locale (#18739) : seulement quand nos heures diffèrent maintenant.
                            LocalTimePersonLine(userId = profile.id)
                            // Son sommeil (#18740) : « Dort depuis 23:40 », et « Partager mon sommeil avec X » dès Proche.
                            SleepPersonSection(
                                userId = profile.id,
                                name = header.displayName,
                                surface = SleepPersonSurface.PROFILE,
                            )
                            // Son malaise (#18749) : son état, et « Prévenir X si je ne me sens pas bien » au Sang.
                            UnwellPersonSection(
                                userId = profile.id,
                                name = header.displayName,
                                surface = UnwellPersonSurface.PROFILE,
                            )
                            // Dispo pour un appel (#18743) : « Dispo pour un appel jusqu'à 18:30 », et « Lui montrer quand je
                            // suis dispo pour un appel » dès Ami, coché par défaut.
                            CallAvailabilityPersonSection(
                                userId = profile.id,
                                name = header.displayName,
                                surface = CallAvailabilityPersonSurface.PROFILE,
                            )
                            // Ses pas du jour (#18750) : son état, et « Partager mes pas du jour avec X » au Sang.
                            DailyActivityPersonSection(
                                userId = profile.id,
                                name = header.displayName,
                                surface = DailyActivityPersonSurface.PROFILE,
                            )
                            // Son mode de déplacement (#18742) : son état, et le partage au Sang, jamais pré-coché.
                            MotionPersonSection(
                                userId = profile.id,
                                name = header.displayName,
                                surface = MotionPersonSurface.PROFILE,
                            )
                            // Sa distance (#18752) : « à 3,2 km », rien sans état ou une fois expiré.
                            BloodDistancePersonLine(userId = profile.id, name = header.displayName)
                        }
                        AnimatedContent(
                            targetState = tabs.selected,
                            transitionSpec = { profileTabTransition(initialState, targetState, reduceMotion) },
                            label = "profile-tab-content",
                        ) { tab ->
                            Column(verticalArrangement = Arrangement.spacedBy(MeeshySpacing.lg)) {
                                ProfileSheetTabContent(
                                    tab = tab,
                                    state = state,
                                    profile = profile,
                                    header = header,
                                    details = details,
                                    accent = accent,
                                    plan = plan,
                                    isOpeningConversation = actionsState.isOpeningConversation,
                                    isInteractionDisabled = isBlockedByMe || state.isBlockedByTarget,
                                    environment = environment,
                                    actions = actions,
                                    sharedConversations = sharedConversations.takeIf { it.userId == profile.id },
                                )
                            }
                        }
                    }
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

/** Le contenu de l'onglet choisi (miroir de `tabContent` iOS). */
@Composable
private fun ProfileSheetTabContent(
    tab: ProfileTab,
    state: UserProfileSheetUiState,
    profile: MeeshyUser,
    header: ProfileHeaderPresentation,
    details: ProfileDetailsPresentation,
    accent: Color,
    plan: ProfileActionPlan?,
    isOpeningConversation: Boolean,
    isInteractionDisabled: Boolean,
    environment: ProfileSheetEnvironment,
    actions: ProfileActionCallbacks,
    sharedConversations: ProfileSharedConversationsState?,
) {
    when (tab) {
        ProfileTab.POSTS -> environment.postsContent?.invoke(profile.id)
            ?: ProfilePostsRow(onClick = { environment.onViewPosts(profile.id) })
        ProfileTab.CONVERSATIONS -> {
            val rows = sharedConversations?.rows.orEmpty()
            ProfileConversationsTab(
                view = ProfileConversationsView.of(
                    hasRows = rows.isNotEmpty(),
                    interactionsDisabled = isInteractionDisabled,
                    canMessage = !state.isSelf && plan?.canMessage == true,
                ),
                rows = rows,
                isOpeningConversation = isOpeningConversation,
                onOpen = environment.onOpenConversation,
                onSendMessage = actions.onSendMessage,
            )
        }
        ProfileTab.DETAILS -> ProfileDetailsTab(details = details, accent = accent)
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
