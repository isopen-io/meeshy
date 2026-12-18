package me.meeshy.app.navigation

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.consumeWindowInsets
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Scaffold
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import android.net.Uri
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.currentBackStackEntryAsState
import androidx.navigation.compose.rememberNavController
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.map
import androidx.navigation.NavHostController
import me.meeshy.app.auth.AuthViewModel
import me.meeshy.app.auth.LoggingOutVeil
import me.meeshy.app.auth.guest.GuestSessionEndViewModel
import me.meeshy.app.auth.guest.GuestSessionEndedScreen
import me.meeshy.app.calls.CallBannerReduceStep
import me.meeshy.app.calls.CallBannerReduction
import me.meeshy.app.calls.CallHeaderNamesViewModel
import me.meeshy.app.calls.CallInAppBannerRule
import me.meeshy.app.calls.CallKeepScreenOn
import me.meeshy.app.calls.CallPill
import me.meeshy.app.calls.CallScreenShareViewModel
import me.meeshy.app.calls.CallPillPresenter
import me.meeshy.app.calls.CallStatus
import me.meeshy.app.calls.CallViewModel
import me.meeshy.app.calls.IncomingCallViewModel
import me.meeshy.app.calls.rememberCallHeaderNames
import me.meeshy.app.chat.ChatViewModel
import me.meeshy.app.feed.PostDetailViewModel
import me.meeshy.app.onboarding.OnboardingViewModel
import me.meeshy.app.navigation.auth.WelcomeHost
import me.meeshy.app.onboarding.BeneathOnboarding
import me.meeshy.app.onboarding.hiddenBehindOnboarding
import me.meeshy.app.navigation.graph.CommunityRoutes
import me.meeshy.app.navigation.graph.GameRoutes
import me.meeshy.app.navigation.graph.PersonMapDestinations
import me.meeshy.app.navigation.graph.authNavGraph
import me.meeshy.app.navigation.graph.callNavGraph
import me.meeshy.app.navigation.graph.conversationsNavGraph
import me.meeshy.app.navigation.graph.feedNavGraph
import me.meeshy.app.navigation.graph.settingsNavGraph
import me.meeshy.app.navigation.graph.socialNavGraph
import me.meeshy.app.notifications.NotificationBannerHost
import me.meeshy.app.startup.AppExtensionsViewModel
import me.meeshy.app.startup.AppOverlayStack
import me.meeshy.app.startup.ProvideAppLocals
import me.meeshy.app.upgrade.UpgradeGateHost
import me.meeshy.app.upgrade.UpgradeRequiredViewModel
import me.meeshy.sdk.chrome.FloatingButtonPositionStore
import me.meeshy.sdk.model.call.CallLinkRequest
import me.meeshy.sdk.model.call.screenshare.CallScreenSharePhase
import me.meeshy.sdk.model.rootnav.RootRoute
import me.meeshy.ui.theme.MeeshyTheme

/**
 * A call that ends while minimised leaves the full-screen [CallScreen] un-composed,
 * so its own auto-dismiss never fires. This app-level settle window brings the
 * Activity-scoped [CallViewModel] back to idle after the ended beat, so the next
 * call can start (parity with [CallScreen]'s CALL_ENDED_AUTO_DISMISS_MS).
 */
private const val CALL_ENDED_MINIMISED_SETTLE_MS = 1500L

@Composable
fun MeeshyApp(
    floatingButtonPositions: FloatingButtonPositionStore,
    launchRoute: String? = null,
    onLaunchRouteConsumed: () -> Unit = {},
    warmDeepLink: Uri? = null,
    warmDeepLinkAwaitsAccount: Boolean = false,
    onWarmDeepLinkHandled: () -> Unit = {},
    callLink: CallLinkRequest? = null,
    onCallLinkHandled: () -> Unit = {},
) {
    val navController = rememberNavController()
    val navigator = rememberAppNavigator(navController)
    SheetReturnEffect(navController)
    val authViewModel: AuthViewModel = rememberActivityViewModel()
    val incomingCallViewModel: IncomingCallViewModel = rememberActivityViewModel()
    // Hoisted to the MeeshyApp root → resolved against the Activity's ViewModelStore
    // (like [authViewModel] above), NOT the CALL destination's back-stack entry. This
    // is what lets the call survive minimisation: leaving the CALL screen clears only
    // that entry's store, never this Activity-scoped instance, so the WebRTC session
    // and every collector in [CallViewModel] stay alive while the conversation shows.
    val callViewModel: CallViewModel = rememberActivityViewModel()
    val deepLinkHost: DeepLinkHostViewModel = rememberActivityViewModel()
    // Ne collecte QUE la reference : les StateFlow eux-memes (badges, avatar) sont
    // lus a l'interieur de [MeeshyFloatingChrome], pas ici — sinon toute variation
    // d'un badge invaliderait TOUT MeeshyApp, y compris le lambda `builder` du
    // NavHost ci-dessous, qui perdrait alors son identite et reconstruirait le
    // graphe de navigation entier a chaque notification.
    val chromeViewModel: ChromeViewModel = rememberActivityViewModel()
    val extensions = rememberActivityViewModel<AppExtensionsViewModel>().extensions
    val rootSession: RootSessionViewModel = rememberActivityViewModel()
    val authState by authViewModel.state.collectAsStateWithLifecycle()
    // La passerelle a terminé la session d'un invité de lien : l'appareil est déjà purgé, la racine retombe sur la
    // connexion (état aligné ci-dessous) et l'écran de fin dit pourquoi, à la place du fil.
    val guestEndViewModel: GuestSessionEndViewModel = rememberActivityViewModel()
    val guestEnded by guestEndViewModel.ended.collectAsStateWithLifecycle()
    LaunchedEffect(guestEnded) {
        if (guestEnded != null) authViewModel.onExternalSessionOpened()
    }
    // Ce binaire est sous le plancher de version (426 REST ou `error` socket) : l'écran « Mettre à jour Meeshy » couvre TOUTE
    // la racine, sans sortie, et rien dessous n'est plus lu par TalkBack ni touché ([UpgradeGateHost], #13954).
    val upgradeViewModel: UpgradeRequiredViewModel = rememberActivityViewModel()
    val upgradeRequirement by upgradeViewModel.requirement.collectAsStateWithLifecycle()
    // Seule la PHASE de l'appel est lue ici : l'etat complet change chaque seconde (le chrono),
    // et le lire a la racine recomposerait MeeshyApp et redonnerait au `builder` du NavHost une
    // identite neuve chaque seconde — le graphe reconstruit pendant tout l'appel. La pastille
    // lit l'etat vivant dans [MinimizedCallPill].
    val callStatus by remember(callViewModel) { callViewModel.state.map { it.status }.distinctUntilChanged() }
        .collectAsStateWithLifecycle(initialValue = callViewModel.state.value.status)
    // #19695 : pas de veille tant qu'un appel vit, plein écran comme réduit (la racine lit déjà la phase seule).
    CallKeepScreenOn(callStatus)

    val pendingLink = warmDeepLink != null && warmDeepLinkAwaitsAccount
    LaunchedEffect(authState.isAuthenticated, authState.isRestoringSession, pendingLink) {
        rootSession.onEvent(RootSessionEvent.AuthChanged(authState.isAuthenticated, authState.isRestoringSession))
        rootSession.onEvent(RootSessionEvent.PendingLinkChanged(pendingLink))
    }
    val rootState by rootSession.state.collectAsStateWithLifecycle()

    LaunchedEffect(authState.isAuthenticated) {
        chromeViewModel.warmUpIfAuthenticated(authState.isAuthenticated)
    }

    val navBackStack by navController.currentBackStackEntryAsState()
    val currentRoute = navBackStack?.destination?.route
    // Le calque d'accueil recouvre le contenu et le chrome flottant (iOS `onboardingPresence.isPresented`) : seule la
    // BOOLÉENNE est lue ici, la racine ne se recompose pas à chaque carte.
    val onboardingViewModel: OnboardingViewModel = rememberActivityViewModel()
    val onboardingPresented by remember(onboardingViewModel) {
        onboardingViewModel.state.map { it.isPresented }.distinctUntilChanged()
    }.collectAsStateWithLifecycle(initialValue = onboardingViewModel.isPresented)
    val onboardingCovers = OnboardingRootRules.coversRoot(onboardingPresented, currentRoute)
    val showMenuFab = floatingChromeVisible(currentRoute, isOnboardingPresented = onboardingCovers)
    val onCallScreen = currentRoute == CallRoute.PATTERN

    // Settle a call that ended while minimised: [CallScreen]'s own auto-dismiss only
    // runs while it is composed, so an ended call left in the pill would strand the
    // Activity-scoped FSM in ENDED and block the next call. The pill has already
    // vanished (ENDED is not a pill status); this only resets the state machine.
    LaunchedEffect(callStatus, onCallScreen) {
        if (callStatus == CallStatus.ENDED && !onCallScreen) {
            delay(CALL_ENDED_MINIMISED_SETTLE_MS)
            callViewModel.dismiss()
        }
    }

    val startDestination = remember(authState.isAuthenticated) { if (authState.isAuthenticated) Routes.CONVERSATIONS else Routes.LOGIN }

    // Deep-link from a notification tap / full-screen call intent: navigate once
    // the graph is live and the user is authenticated, then mark it consumed so a
    // recomposition never re-navigates. An unauthenticated launch defers until
    // sign-in resolves (the route survives in Activity state across the login gate).
    LaunchedEffect(launchRoute, authState.isAuthenticated) {
        // Les liens d'e-mail a jeton (connexion, adresse prouvee, nouveau mot de passe) sont les SEULES
        // destinations de lancement legitimes hors session : ce sont eux qui en ouvrent une ou qui
        // choisissent le mot de passe. Tout le reste (chat, appel) attend l'authentification.
        if (launchRoute != null && (authState.isAuthenticated || LaunchRouter.opensWithoutSession(launchRoute))) {
            navController.navigateSingleTop(launchRoute)
            onLaunchRouteConsumed()
        }
    }

    // Un lien `meeshy://` / App Link / raccourci d'icône reçu alors que l'app est DÉJÀ ouverte
    // (MainActivity.onNewIntent) : les navDeepLink du graphe ne sont lus qu'au démarrage, c'est
    // donc ici qu'on rejoue l'intent, comme le routeur de liens d'iOS (`.onOpenURL`). Il attend la
    // session, puis la pile se refait avec la liste dessous (le retour revient à la liste).
    LaunchedEffect(warmDeepLink, authState.isAuthenticated, authState.hasAccount) {
        val uri = warmDeepLink ?: return@LaunchedEffect
        if (!WarmDeepLink.mayReplay(authState.isAuthenticated, authState.hasAccount, warmDeepLinkAwaitsAccount)) return@LaunchedEffect
        if (!deepLinkHost.open(uri.toString(), navController)) WarmDeepLink.open(navController, uri)
        onWarmDeepLinkHandled()
    }

    // App-level ring: a foreground `call:initiated` socket offer navigates into the
    // incoming-call screen (the Android analogue of iOS CallManager.shared observed
    // at RootView). Reads the live destination per offer so a second offer mid-call
    // yields no route (call-waiting stays with CallViewModel's banner).
    // Une session fermée par le serveur (révoquée, expirée) se ferme dans le SDK (`SessionRevocationCenter`) ;
    // SessionRevocationOverlay aligne la racine et explique pourquoi.
    // #23185 — la bannière rangée (geste vers le haut) laisse l'appel sonner dans le bandeau ; « Décrocher » réduit ensuite.
    var bannerStowed by rememberSaveable { mutableStateOf(false) }
    var reduceAfterAnswer by remember { mutableStateOf<CallBannerReduction?>(null) }
    LaunchedEffect(Unit) {
        incomingCallViewModel.incomingOffers.collect { offer ->
            // #23185 — au premier plan l'appel sonne dans la grande bannière (iOS) : l'écran d'en dessous reste utilisable.
            val ringing = LaunchRouter.incomingBannerConfig(offer, navController.currentDestination?.route, callViewModel.state.value.status)
            if (ringing != null) {
                bannerStowed = false
                callViewModel.start(ringing)
            } else {
                LaunchRouter.routeIncomingSocketOffer(offer, navController.currentDestination?.route)
                    ?.let { navController.navigateSingleTop(it) }
            }
        }
    }
    LaunchedEffect(callStatus) { if (callStatus != CallStatus.INCOMING) bannerStowed = false }

    CompositionLocalProvider(LocalAppNavigator provides navigator, floatingRestingHeadProvision()) {
    UpgradeGateHost(requirement = upgradeRequirement) {
    ShareLaunchHost(navController) {
    // #19701 — l'appel réduit a deux pas, la capsule puis la vignette ; rouvrir l'appel rend la capsule.
    var callVignette by rememberSaveable { mutableStateOf(false) }
    val callReduced = CallPillPresenter.shouldShow(callStatus, onCallScreen) ||
        CallInAppBannerRule.showsStowedPill(callStatus, onCallScreen, bannerStowed)
    LaunchedEffect(callReduced) { if (!callReduced) callVignette = false }
    LaunchedEffect(reduceAfterAnswer, callStatus, onCallScreen) {
        val reduction = reduceAfterAnswer ?: return@LaunchedEffect
        when (CallInAppBannerRule.reduceStep(callStatus, onCallScreen)) {
            CallBannerReduceStep.Wait -> Unit
            CallBannerReduceStep.GiveUp -> reduceAfterAnswer = null
            CallBannerReduceStep.Reduce -> {
                callVignette = reduction == CallBannerReduction.Vignette
                reduceAfterAnswer = null
                navController.popBackStack(CallRoute.PATTERN, inclusive = true)
            }
        }
    }
    ProvideViewerCallPill(callViewModel, navController, shown = callReduced && !callVignette) {
    Box(modifier = Modifier.fillMaxSize()) {
        Scaffold(
            containerColor = MeeshyTheme.tokens.backgroundPrimary,
            // Pas de floatingActionButton (les boutons deplacables se posent par-dessus le
            // NavHost) et `contentWindowInsets` a ZERO : chaque destination porte ses propres
            // insets, ce qui laisse le fond de marque plein ecran (edge-to-edge).
            contentWindowInsets = WindowInsets(0, 0, 0, 0),
        ) { padding ->
            Box(modifier = Modifier.fillMaxSize().rootPresentationContent().hiddenBehindOnboarding(onboardingCovers)) {
                val showsCallPill = callReduced && !callVignette
                val miniPlayerShown by rememberMiniPlayerShown()
                val playerBannerShown = rememberPlayerBannerShown(hosted = showMenuFab, free = !showsCallPill && !miniPlayerShown)
                // The minimised-call pill PUSHES the destination down instead of floating
                // over it: pinned under the status bar, it would lie under the system status
                // window (its controls untappable) and cover the destination's top bar. The
                // pill takes the status-bar inset, so the destination below consumes it.
                Column(modifier = Modifier.fillMaxSize().padding(padding)) {
                    // A live, non-incoming call while off the CALL screen (#17767 : elle arrive et repart en mouvement).
                    AnimatedMinimizedCallPill(
                        visible = showsCallPill,
                        callViewModel = callViewModel,
                        navController = navController,
                        onCollapse = { if (callStatus != CallStatus.INCOMING) callVignette = true },
                        onRingingTap = { bannerStowed = false },
                    )
                    // Le mini-lecteur audio (iOS `MiniAudioPlayerBar`) se range SOUS la pastille d'appel et pousse la destination.
                    MediaTopBarSlot(navController, navigator, callPillShown = showsCallPill, screenCoversChrome = onCallScreen)
                    GamePlayerBannerSlot(visible = playerBannerShown, navController = navController)
                    // Le bandeau « Validez votre compte » (#13854) se range SOUS la pastille d'appel et AU-DESSUS de
                    // la destination, qu'il comprime au lieu de la recouvrir : le ✕ du compositeur reste entier.
                    PendingLinkBanner(isVisible = rootState.showsPendingLinkNotice && currentRoute == Routes.LOGIN)
                    ActivationInviteBandHost(
                        navController = navController,
                        currentRoute = currentRoute,
                        modifier = Modifier
                            .weight(1f)
                            .then(if (showsCallPill || miniPlayerShown || playerBannerShown) Modifier.consumeWindowInsets(WindowInsets.statusBars) else Modifier),
                    ) {
                        ProvideAppLocals(extensions.localsProviders) {
                            // Le retour interactif depuis le bord (#13364) : UN site, armé par le registre des routes.
                            EdgeSwipeBackHost(
                                enabled = NavBackChrome.edgeSwipeBackEnabled(currentRoute),
                                canGoBack = { navController.previousBackStackEntry != null },
                                modifier = Modifier.fillMaxSize(),
                            ) {
                                NavHost(
                                    navController = navController,
                                    startDestination = startDestination,
                                    enterTransition = { stackEnter() },
                                    exitTransition = { stackExit() },
                                    popEnterTransition = { stackPopEnter() },
                                    popExitTransition = { stackPopExit() },
                                ) {
                                    authNavGraph(navController, authViewModel)
                                    conversationsNavGraph(navController, authViewModel, callStatus)
                                    feedNavGraph(navController)
                                    callNavGraph(navController, callViewModel)
                                    socialNavGraph(navController)
                                    settingsNavGraph(navController, authViewModel)
                                    mediaRoutes(navController)
                                    extensions.graphContributors.forEach { it.contribute(this, navController) }
                                }
                            }
                        }
                    }
                }

                // Les deux boutons flottants (parite iOS RootView.draggableFloatingButtons),
                // par-dessus le NavHost. Leurs StateFlow sont lus DANS MeeshyFloatingChrome,
                // jamais ici : une pastille qui bouge ne reconstruit pas le graphe.
                if (showMenuFab) {
                    MeeshyFloatingChrome(
                        navController = navController,
                        currentRoute = currentRoute,
                        floatingButtonPositions = floatingButtonPositions,
                    )
                }
            }
        }

        RootUndecidedCover(visible = rootState.route == RootRoute.NONE)

        // Les calques posés SOUS le parcours d'accueil ne sont ni lus ni atteignables par TalkBack tant qu'il couvre l'écran.
        BeneathOnboarding(isCovered = onboardingCovers) {
            // #4457 — la banniere in-app se monte UNE fois, ICI, par-dessus la navigation (une
            // banniere SUIT le lecteur : une instance par ecran en ferait autant de rivales).
            val bannerPeek = rememberBannerPeekState()
            NotificationBannerHost(
                onPreviewConversation = bannerPeek::show,
                activeConversationId = navBackStack?.arguments?.getString(ChatViewModel.CONVERSATION_ID_ARG),
                activePostId = navBackStack?.arguments?.getString(PostDetailViewModel.POST_ID_ARG),
                onOpenConversation = { navigator.openConversation(it) },
                onOpenPost = { navController.navigateSingleTop(Routes.postDetail(it)) },
                onOpenGame = { navController.navigateSingleTop(GameRoutes.route(it)) },
                onOpenCommunity = { navController.navigateSingleTop(CommunityRoutes.detail(it)) },
                onOpenPersonMap = { navController.navigateSingleTop(PersonMapDestinations.route(it)) },
            )

            BannerPeekSheetHost(bannerPeek) { navigator.openConversation(it) }
            AppOverlayStack(extensions.overlays, navController)
            MediaOverlayHost(navController)

            EngagementRevealHost(navController)
        }

        CallLinkHost(
            request = callLink,
            isAuthenticated = authState.isAuthenticated,
            onHandled = onCallLinkHandled,
            navController = navController,
        )

        ArrivalCelebrationHost()

        // #23185 — la grande bannière de l'appel qui sonne : verre, refuser / répondre, glissé (bas = décrocher plein écran, haut = ranger).
        IncomingCallBannerHost(
            callViewModel = callViewModel,
            shown = CallInAppBannerRule.showsBanner(callStatus, onCallScreen, bannerStowed),
            onAnswer = {
                reduceAfterAnswer = CallInAppBannerRule.reductionAfterAnswer(callViewModel.activeConfig.isVideo)
                navController.navigateSingleTop(CallRoute.answer(callViewModel.activeConfig))
            },
            onOpen = { navController.navigateSingleTop(CallRoute.answer(callViewModel.activeConfig)) },
            onStow = { bannerStowed = true },
            modifier = Modifier.align(Alignment.TopCenter),
        )

        // #19701 — la vignette de l'appel réduit, au-dessus de la navigation, des bannières et des calques de l'app.
        if (callReduced && callVignette) MinimizedCallVignette(callViewModel, navController)

        // Dernier calque du chrome, au-dessus de tout sauf du rideau de démarrage (iOS `.onboardingHost`).
        OnboardingHost(
            navController = navController,
            onboarding = onboardingViewModel,
            authViewModel = authViewModel,
            isAuthenticated = authState.isAuthenticated,
            currentRoute = currentRoute,
        )

        guestEnded?.let { ended ->
            GuestSessionEndedScreen(
                end = ended.end,
                onNewLink = { identifier ->
                    guestEndViewModel.dismiss()
                    navController.navigate(Routes.guestJoin(identifier)) { launchSingleTop = true }
                },
                onHome = guestEndViewModel::dismiss,
            )
        }

        VisitorContentHost(navController = navController, isAuthenticated = authState.isAuthenticated)

        WelcomeHost(navController, authViewModel, authState.isAuthenticated)

        NotificationPermissionOnArrival(isAuthenticated = authState.isAuthenticated)

        OverlayHost()

        LoggingOutVeil(visible = authState.isLoggingOut)

        SplashOverlay()
    }
    }
    }
    }
    }
}


/** La pastille d'appel reduit : seule a lire l'etat VIVANT (chrono compris), elle seule se recompose chaque seconde. */
@Composable
internal fun MinimizedCallPill(
    callViewModel: CallViewModel,
    navController: NavHostController,
    modifier: Modifier = Modifier,
    onCollapse: (() -> Unit)? = null,
    onRingingTap: () -> Unit = {},
    screenShare: CallScreenShareViewModel = hiltViewModel(),
    namesSource: CallHeaderNamesViewModel = hiltViewModel(),
) {
    val headerNames by rememberCallHeaderNames(callViewModel.activeConfig.conversationId, namesSource)
    val callState by callViewModel.state.collectAsStateWithLifecycle()
    val callPeerVisual by callViewModel.peerVisual.collectAsStateWithLifecycle()
    val share by screenShare.state.collectAsStateWithLifecycle()
    CallPill(
        state = callState,
        peerAvatarUrl = callPeerVisual.avatarUrl,
        peerUserId = callViewModel.activeConfig.peerId,
        names = headerNames,
        onClick = {
            // #23185 — un appel rangé qui sonne rend sa bannière ; un appel vivant rouvre l'écran plein.
            if (callState.status == CallStatus.INCOMING) {
                onRingingTap()
            } else {
                navController.navigate(CallRoute.reopen(callViewModel.activeConfig)) {
                    launchSingleTop = true
                }
            }
        },
        onToggleMute = callViewModel::toggleMute,
        onToggleSpeaker = callViewModel::toggleSpeaker,
        onHangUp = if (callState.status == CallStatus.INCOMING) callViewModel::decline else callViewModel::hangUp,
        modifier = modifier,
        isScreenSharing = share.phase == CallScreenSharePhase.Sharing,
        onStopScreenShare = screenShare::stop,
        reduceMotion = FeedOverlayTransition.reduceMotion,
        onCollapse = onCollapse,
    )
}
