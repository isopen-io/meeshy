package me.meeshy.app.navigation.graph

import com.google.common.truth.Truth.assertThat
import me.meeshy.app.navigation.Routes
import me.meeshy.core.kernel.kept.KernelKeptLink
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/** #26059 (miroir de `KernelBookmarkList.open`, iOS) — « Ouvrir » mène un signet là où il vit. */
@RunWith(RobolectricTestRunner::class)
class KernelLinkRouteTest {
    private fun route(type: String) = KernelDestinations.linkRoute(KernelKeptLink.Post("p1", type))

    @Test
    fun `a story opens in its reader, a mood in its surface, everything else in its page`() {
        assertThat(route("STORY")).isEqualTo(StoryRoutes.storyPost("p1"))
        assertThat(route("status")).isEqualTo(Routes.moodSpotlight("p1"))
        listOf("POST", "REEL", "LIVE").forEach { assertThat(route(it)).isEqualTo(Routes.postDetail("p1")) }
    }

    @Test
    fun `a community opens on its page`() {
        assertThat(KernelDestinations.linkRoute(KernelKeptLink.Community("c1"))).isEqualTo(CommunityRoutes.detail("c1"))
    }
}
