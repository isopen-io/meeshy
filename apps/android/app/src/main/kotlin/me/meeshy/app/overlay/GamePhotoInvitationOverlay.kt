package me.meeshy.app.overlay

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.navigation.NavHostController
import androidx.navigation.compose.currentBackStackEntryAsState
import dagger.Binds
import dagger.Module
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import dagger.multibindings.IntoSet
import javax.inject.Inject
import kotlinx.coroutines.flow.map
import me.meeshy.app.calls.ActiveCallSnapshotHolder
import me.meeshy.app.game.photo.GamePhotoInvitationFeed
import me.meeshy.app.game.photo.GamePhotoInvitationGate
import me.meeshy.app.game.photo.GamePhotoInvitationSlot
import me.meeshy.app.game.photo.GamePhotoInvitationsHost
import me.meeshy.app.game.photo.GamePhotoNotebooks
import me.meeshy.app.navigation.OnboardingRootRules
import me.meeshy.app.navigation.Routes
import me.meeshy.app.navigation.graph.GameRoutes
import me.meeshy.app.navigation.navigateSingleTop
import me.meeshy.app.navigation.tabRoutes
import me.meeshy.app.startup.AppOverlay
import me.meeshy.sdk.engagement.EngagementProgressRepository
import me.meeshy.sdk.game.GameDevicePrefsStore
import me.meeshy.sdk.game.GameMomentPresence
import me.meeshy.sdk.game.OnboardingPresence
import me.meeshy.sdk.model.game.pages.GamePage
import me.meeshy.sdk.session.SessionRepository

/**
 * Où l'invitation à immortaliser peut paraître (#20755, iso de `PlayerBannerPlacement` et du contexte de
 * `GamePhotoInvitationSlot`, iOS #20818) : sur un écran principal — les destinations de premier niveau, celles qui
 * portent le chrome flottant —, jamais sur un fil, Progression, une page du jeu ou les réels, qui sont des routes
 * profondes. Le composer et la story sont des routes eux aussi ; ils se nomment quand même, pour que la règle se lise.
 */
internal object GamePhotoInvitationPlacement {

    fun composerOrStoryOpen(route: String?): Boolean =
        OnboardingRootRules.isStoryComposer(route) || route?.startsWith(STORY_PREFIX) == true

    fun context(route: String?, callLive: Boolean, onboarding: Boolean, momentOnScreen: Boolean): GamePhotoInvitationGate.Context =
        GamePhotoInvitationGate.Context(
            hosted = route != null && route in tabRoutes,
            callLive = callLive,
            composerOrStoryOpen = composerOrStoryOpen(route),
            onboarding = onboarding,
            momentOnScreen = momentOnScreen,
        )

    /** `story/{userId}?storyId=…` : la visionneuse de stories ([Routes.STORY_VIEWER]). */
    private val STORY_PREFIX = Routes.STORY_VIEWER.substringBefore('{')
}

/**
 * L'invitation à immortaliser, montée UNE fois au-dessus du `NavHost` (iso de la couche du haut d'iOS,
 * `CallPresentationLayer`). Elle nourrit la file de chaque lecture du CACHE du jeu — aucune requête — et pose la bannière
 * quand l'écran est libre. « Ne plus me proposer » ouvre les réglages du jeu.
 */
class GamePhotoInvitationOverlay @Inject constructor(
    private val host: GamePhotoInvitationsHost,
    private val notebooks: GamePhotoNotebooks,
    private val session: SessionRepository,
    private val prefs: GameDevicePrefsStore,
    private val engagement: EngagementProgressRepository,
    private val callHolder: ActiveCallSnapshotHolder,
    private val onboarding: OnboardingPresence,
    private val moment: GameMomentPresence,
) : AppOverlay {
    override val order: Int = 700

    @Composable
    override fun Content(navController: NavHostController) {
        val invitations = host.invitations
        LaunchedEffect(invitations) {
            GamePhotoInvitationFeed.follow(
                userId = session.currentUser.map { it?.id },
                offersPhotos = prefs.prefs.map { it.offersPhotos },
                game = engagement.observeCachedGame(),
                forget = invitations::forget,
                observe = { userId, game -> invitations.observe(userId, game) },
            )
        }
        val entry by navController.currentBackStackEntryAsState()
        val user by session.currentUser.collectAsState()
        val devicePrefs by prefs.prefs.collectAsState(initial = prefs.current())
        val call by callHolder.snapshot.collectAsState()
        val onboardingShown by onboarding.isPresented.collectAsState()
        val momentShown by moment.isPresented.collectAsState()
        val userId = user?.id
        GamePhotoInvitationSlot(
            invitations = invitations,
            userId = userId,
            reads = GamePhotoInvitationGate.reads(userId, devicePrefs.offersPhotos),
            context = GamePhotoInvitationPlacement.context(
                route = entry?.destination?.route,
                callLive = call != null,
                onboarding = onboardingShown,
                momentOnScreen = momentShown,
            ),
            notebook = { notebooks.current() },
            onOpenSettings = { navController.navigateSingleTop(GameRoutes.page(GamePage.Settings)) },
        )
    }
}

@Module
@InstallIn(SingletonComponent::class)
internal interface GamePhotoInvitationOverlayModule {
    @Binds
    @IntoSet
    fun bind(overlay: GamePhotoInvitationOverlay): AppOverlay
}
