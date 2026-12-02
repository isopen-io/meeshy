package me.meeshy.app.overlay

import com.google.common.truth.Truth.assertThat
import me.meeshy.app.navigation.Routes
import me.meeshy.app.navigation.graph.GameRoutes
import me.meeshy.app.navigation.tabRoutes
import org.junit.Test

/**
 * Où l'invitation à immortaliser peut paraître sur Android (#20755) : iso de `PlayerBannerPlacement.hosts` (iOS) — un
 * écran principal, jamais un fil, Progression, une page du jeu, le composer ou une story.
 */
class GamePhotoInvitationPlacementTest {

    private fun context(route: String?) =
        GamePhotoInvitationPlacement.context(route, callLive = false, onboarding = false, momentOnScreen = false)

    @Test
    fun `chaque destination de premier niveau porte l'invitation`() {
        tabRoutes.forEach { route -> assertThat(context(route).hosted).isTrue() }
        assertThat(context(Routes.CONVERSATIONS).hosted).isTrue()
        assertThat(context(Routes.FEED).hosted).isTrue()
    }

    @Test
    fun `un fil Progression ou une page du jeu ne la portent pas`() {
        listOf(Routes.CHAT, GameRoutes.PROGRESSION, GameRoutes.PAGE, GameRoutes.NOTEBOOK, null).forEach { route ->
            assertThat(context(route).hosted).isFalse()
        }
    }

    @Test
    fun `le composer et la visionneuse de stories se nomment comme occupes`() {
        listOf(Routes.STORY_VIEWER, Routes.STORY_COMPOSER, Routes.STORY_COMPOSER_ROUTE, Routes.COMPOSER).forEach { route ->
            val placed = context(route)
            assertThat(placed.composerOrStoryOpen).isTrue()
            assertThat(placed.hosted).isFalse()
        }
        assertThat(context(Routes.CONVERSATIONS).composerOrStoryOpen).isFalse()
    }

    @Test
    fun `l'appel l'onboarding et la celebration passent tels quels`() {
        val placed = GamePhotoInvitationPlacement.context(Routes.CONVERSATIONS, callLive = true, onboarding = true, momentOnScreen = true)

        assertThat(placed.callLive).isTrue()
        assertThat(placed.onboarding).isTrue()
        assertThat(placed.momentOnScreen).isTrue()
    }
}
