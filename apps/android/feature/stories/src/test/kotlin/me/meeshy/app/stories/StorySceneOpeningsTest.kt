package me.meeshy.app.stories

import androidx.compose.animation.core.Animatable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.unit.dp
import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.flowOf
import me.meeshy.sdk.model.PostType
import me.meeshy.sdk.model.contentcard.ContentCard
import me.meeshy.sdk.model.contentcard.ContentCardAuthor
import me.meeshy.sdk.model.contentcard.ContentCardStats
import me.meeshy.sdk.model.contentcard.ContentLinkCardState
import me.meeshy.sdk.model.deeplink.ContentLinkTarget
import me.meeshy.sdk.model.scene.SceneContentCard
import me.meeshy.sdk.model.scene.SceneContentRef
import me.meeshy.sdk.model.scene.SceneLink
import me.meeshy.sdk.model.scene.SceneLinkStyle
import me.meeshy.ui.component.contentcard.ContentLinkCards
import me.meeshy.ui.component.contentcard.LocalContentLinkCards
import me.meeshy.ui.story.LocalSceneOpenings
import me.meeshy.ui.story.SCENE_OPENING_TAG
import me.meeshy.ui.story.SceneOpenings
import me.meeshy.ui.story.SceneReading
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * #25072, #26805, #26806 — une scène LUE ouvre ses liens, ses mentions et ses cartes de publication ; une vignette compte ses
 * cartes sans rien ouvrir ; le composeur et l'image exportée ne font ni l'un ni l'autre.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "en-w411dp-h891dp")
class StorySceneOpeningsTest {

    @get:Rule
    val compose = createComposeRule()

    private val postId = "66f0c0ffee0000000000beef"

    private val link = StoryStickerView(
        id = "link", emoji = "🔗", imageUrl = null, x = 0.5, y = 0.2, rotation = 0.0, sideFraction = 0.12,
        templateId = SceneLinkStyle.PILL, slots = SceneLink.slots("https://exemple.fr/menu").orEmpty(),
    )
    private val publication = StoryStickerView(
        id = "card", emoji = "🔗", imageUrl = null, x = 0.5, y = 0.6, rotation = 0.0, sideFraction = 0.12,
        templateId = SceneLinkStyle.CARD, slots = SceneContentCard.slots("https://meeshy.me", PostType.POST, postId),
    )
    private val retouchedMention = StoryTextObjectView(
        id = "mention", text = "ma Léa", x = 0.5, y = 0.85, scale = 1.0, rotation = 0.0, fontSize = 48.0, colorHex = "FFFFFF",
        align = "center", referenceUserId = "u1",
    )
    private val slide = StorySlideView(
        id = "s1", text = "", isTranslated = false, imageUrl = null, accentHex = "6366F1",
        textObjects = listOf(retouchedMention, retouchedMention.copy(id = "words", text = "Bonjour", y = 0.4, referenceUserId = null)),
        stickers = listOf(link, publication),
    )

    private fun card(isPublic: Boolean = true) = ContentCard(
        postId = postId, type = PostType.POST, author = ContentCardAuthor(id = "u2", name = "Béa", avatarUrl = null), text = "Au marché",
        moodEmoji = null, media = null,
        stats = ContentCardStats(views = 12, likes = 5, comments = 1, bookmarks = 0, isBookmarkedByMe = false, isLikedByMe = false, isViewedByMe = null),
        createdAtIso = null, isPublic = isPublic,
    )

    private class Doors : SceneOpenings {
        val opened = mutableListOf<String>()
        val counted = mutableListOf<String>()
        override fun openLink(url: String) { opened += "link:$url" }
        override fun openPublication(ref: SceneContentRef, card: ContentCard) { opened += "card:${ref.postId}" }
        override fun openProfile(userId: String) { opened += "profile:$userId" }
        override fun publicationShown(postId: String) { counted += postId }
    }

    private class Cards(private val state: ContentLinkCardState) : ContentLinkCards {
        override fun initial(target: ContentLinkTarget): ContentLinkCardState = state
        override fun states(target: ContentLinkTarget): Flow<ContentLinkCardState> = flowOf(state)
        override fun open(card: ContentCard, target: ContentLinkTarget) = Unit
    }

    private val doors = Doors()

    private fun host(state: ContentLinkCardState = ContentLinkCardState.Card(card()), content: @Composable () -> Unit) {
        compose.setContent {
            MeeshyTheme {
                CompositionLocalProvider(LocalContentLinkCards provides Cards(state), LocalSceneOpenings provides doors) {
                    Box(Modifier.size(360.dp, 640.dp)) { content() }
                }
            }
        }
        compose.waitForIdle()
    }

    private fun scene(reading: SceneReading?, state: ContentLinkCardState = ContentLinkCardState.Card(card())) = host(state) {
        StorySceneOverlays(
            slide = slide, progress = remember { Animatable(0f) }, slideDurationMs = 6_000, playing = false, muted = true,
            players = false, reading = reading,
        )
    }

    @Test
    fun `a read scene opens the link, the publication and the person of a mention whose words were changed`() {
        scene(SceneReading(doors))

        compose.onNodeWithContentDescription("exemple.fr").performClick()
        compose.onNodeWithContentDescription("Post by Béa", substring = true).performClick()
        compose.onNodeWithContentDescription("ma Léa").performClick()

        assertThat(doors.opened).containsExactly("link:https://exemple.fr/menu", "card:$postId", "profile:u1").inOrder()
        assertThat(doors.counted).containsExactly(postId)
    }

    @Test
    fun `a text that names nobody stays inert`() {
        scene(SceneReading(doors))
        compose.onAllNodesWithTag(SCENE_OPENING_TAG).assertCountEquals(3)
    }

    @Test
    fun `a thumbnail counts the publication it shows, and leaves the touch to its host`() {
        scene(SceneReading(doors, opens = false))

        compose.onAllNodesWithTag(SCENE_OPENING_TAG).assertCountEquals(0)
        assertThat(doors.counted).containsExactly(postId)
    }

    @Test
    fun `a neighbour page mounted in advance counts nothing`() {
        scene(SceneReading(doors, isOnScreen = false))
        assertThat(doors.counted).isEmpty()
    }

    @Test
    fun `a publication out of reach neither opens nor counts`() {
        scene(SceneReading(doors), ContentLinkCardState.Unavailable(null))

        compose.onNodeWithContentDescription("This content is no longer available").assertExists()
        assertThat(doors.counted).isEmpty()
    }

    @Test
    fun `the composer and its preview neither open nor count`() {
        scene(reading = null)

        compose.onAllNodesWithTag(SCENE_OPENING_TAG).assertCountEquals(0)
        assertThat(doors.counted).isEmpty()
    }

    private fun export(isPublic: Boolean) = host(ContentLinkCardState.Card(card(isPublic))) {
        StoryExportScene(
            slide = slide, withBackground = true, progress = remember { Animatable(0f) }, slideDurationMs = 6_000, onImageResolved = {},
        )
    }

    @Test
    fun `the exported image keeps a private publication neutral`() {
        export(isPublic = false)

        compose.onNodeWithText("Au marché", substring = true, useUnmergedTree = true).assertDoesNotExist()
        compose.onNodeWithText("Béa", substring = true, useUnmergedTree = true).assertDoesNotExist()
        assertThat(doors.counted).isEmpty()
    }

    @Test
    fun `the exported image shows a public publication, and still counts nothing`() {
        export(isPublic = true)

        compose.onNodeWithText("Béa", substring = true, useUnmergedTree = true).assertExists()
        assertThat(doors.counted).isEmpty()
    }

    @Test
    fun `TalkBack reaches each opening from the canvas, which is one element`() {
        val quiet = StoryCanvasA11yActions({}, {}, {}, {}, {})
        host {
            Box(Modifier.size(100.dp).testTag("canvas").storyCanvasAccessibility(slide, 0, 1, "Alice", null, paused = false, fullscreen = false, actions = quiet))
        }
        val opened = compose.onNodeWithTag("canvas").fetchSemanticsNode().config.getOrNull(SemanticsActions.CustomActions).orEmpty().drop(5)

        assertThat(opened.map { it.label.substringBefore(',') }).containsExactly("Open link", "Open post", "Open profile").inOrder()
        compose.runOnIdle { opened.forEach { it.action() } }
        assertThat(doors.opened).containsExactly("link:https://exemple.fr/menu", "card:$postId", "profile:u1").inOrder()
    }
}
