package me.meeshy.app.navigation

import com.google.common.truth.Truth.assertThat
import me.meeshy.app.navigation.graph.StoryRoutes
import me.meeshy.sdk.model.ApiAuthor
import me.meeshy.sdk.model.ApiPost
import me.meeshy.sdk.model.PostType
import me.meeshy.sdk.model.contentcard.ContentCardProjection
import me.meeshy.sdk.model.navigation.NavigationHubRule.Decision
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/**
 * Le toucher d'une carte de contenu ouvre son FLUX, jamais le détail (#21338, iOS `ContentCardFlow`) : le post dans le
 * Feed positionné sur lui, la story dans le groupe de son auteur, l'humeur sur son écran, le réel dans le lecteur.
 */
@RunWith(RobolectricTestRunner::class)
class ContentLinkRouteTest {

    private val id = "66f0c0ffee0000000000c0de"

    private val authorId = "6ada27bf28983c39d9838be9"

    private fun routeOf(type: String, author: ApiAuthor? = ApiAuthor(id = authorId, username = "amani")) =
        ContentLinkRoute.of(ContentCardProjection.of(ApiPost(id = id, type = type, author = author), prefs = null, linkType = null))

    @Test
    fun `each genre opens its flow, never the detail`() {
        assertThat(routeOf("POST")).isEqualTo(ContentLinkRoute.Opening(Routes.FEED, feedFocusPostId = id))
        assertThat(routeOf("STORY")).isEqualTo(ContentLinkRoute.Opening(Routes.story(authorId, id)))
        assertThat(routeOf("STATUS")).isEqualTo(ContentLinkRoute.Opening(Routes.moodSpotlight(id)))
        assertThat(routeOf("REEL")).isEqualTo(ContentLinkRoute.Opening(Routes.reels(id)))
        PostType.entries.forEach { type -> assertThat(routeOf(type.name).route).isNotEqualTo(Routes.postDetail(id)) }
    }

    @Test
    fun `a story whose author is not served still opens the stories reader on itself, never the feed`() {
        assertThat(routeOf("STORY", author = null)).isEqualTo(ContentLinkRoute.Opening(StoryRoutes.storyPost(id)))
    }

    @Test
    fun `send carries the canonical public address of each genre, a story included`() {
        fun urlOf(type: String) = ContentLinkRoute.publicUrl(ContentCardProjection.of(ApiPost(id = id, type = type, author = ApiAuthor(id = authorId, username = "amani")), prefs = null, linkType = null))

        assertThat(urlOf("POST")).isEqualTo("https://meeshy.me/post/$id")
        assertThat(urlOf("REEL")).isEqualTo("https://meeshy.me/reel/$id")
        assertThat(urlOf("STORY")).isEqualTo("https://meeshy.me/story/$id")
        assertThat(urlOf("STATUS")).isEqualTo("https://meeshy.me/mood/$id")
    }

    @Test
    fun `#21339 a content opened from a conversation stacks over it, so back returns to the conversation`() {
        val overTheFeed = listOf(Routes.CONVERSATIONS, Routes.FEED, "chat/42")
        PostType.entries.forEach { type ->
            assertThat(AppNavigator.HUB_RULE.decide(listOf(Routes.CONVERSATIONS, "chat/42"), routeOf(type.name).route)).isEqualTo(Decision.Push)
            assertThat(AppNavigator.HUB_RULE.decide(overTheFeed, routeOf(type.name).route)).isEqualTo(Decision.Push)
        }
    }
}
