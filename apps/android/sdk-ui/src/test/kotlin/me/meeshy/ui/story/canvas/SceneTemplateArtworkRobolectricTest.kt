package me.meeshy.ui.story.canvas

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.test.getUnclippedBoundsInRoot
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.height
import androidx.compose.ui.unit.width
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
import me.meeshy.sdk.model.scene.SceneContentFace
import me.meeshy.sdk.model.scene.SceneContentRef
import me.meeshy.sdk.model.scene.SceneLinkStyle
import me.meeshy.ui.component.contentcard.ContentLinkCards
import me.meeshy.ui.component.contentcard.LocalContentLinkCards
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** #26806 — la carte d'une publication sur une scène : sa taille, et ce qu'une image qui part au serveur en montre. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "en-w411dp-h891dp")
class SceneTemplateArtworkRobolectricTest {

    @get:Rule
    val compose = createComposeRule()

    private val postId = "66f0c0ffee0000000000beef"
    private val slots = SceneContentCard.slots("https://meeshy.me", PostType.POST, postId)

    private fun card(isPublic: Boolean) = ContentCard(
        postId = postId, type = PostType.POST, author = ContentCardAuthor(id = "u2", name = "Béa", avatarUrl = null), text = "Au marché",
        moodEmoji = null, media = null,
        stats = ContentCardStats(views = 12, likes = 5, comments = 1, bookmarks = 0, isBookmarkedByMe = false, isLikedByMe = false, isViewedByMe = null),
        createdAtIso = null, isPublic = isPublic,
    )

    private class Cards(private val state: ContentLinkCardState) : ContentLinkCards {
        override fun initial(target: ContentLinkTarget): ContentLinkCardState = state
        override fun states(target: ContentLinkTarget): Flow<ContentLinkCardState> = flowOf(state)
        override fun open(card: ContentCard, target: ContentLinkTarget) = Unit
    }

    @Test
    fun `a card and a link overflow the square of the sticker, and the touch follows what is painted`() {
        compose.setContent {
            MeeshyTheme {
                Box(Modifier.size(400.dp)) {
                    Box(Modifier.size(40.dp).testTag("square")) {
                        SceneTemplateArtwork(SceneLinkStyle.CARD, slots, side = 40.dp, modifier = Modifier.testTag("card"), face = SceneContentFace.Neutral)
                    }
                }
            }
        }
        val square = compose.onNodeWithTag("square").getUnclippedBoundsInRoot()
        val painted = compose.onNodeWithTag("card").getUnclippedBoundsInRoot()

        assertThat(painted.width.value).isWithin(1f).of(40f * (SceneContentCard.WIDTH / SceneContentCard.DESIGN_SIDE).toFloat())
        assertThat(painted.height.value).isWithin(1f).of(40f * (SceneContentCard.HEIGHT / SceneContentCard.DESIGN_SIDE).toFloat())
        assertThat((painted.left + painted.width / 2).value).isWithin(1f).of((square.left + square.width / 2).value)
        assertThat((painted.top + painted.height / 2).value).isWithin(1f).of((square.top + square.height / 2).value)
    }

    @Test
    fun `an image that leaves the phone shows a private publication neutral, a public one as everybody reads it`() {
        val seen = mutableMapOf<String, SceneContentFace>()
        val ref = SceneContentRef(postId, PostType.POST)
        compose.setContent {
            listOf(true, false).forEach { public ->
                CompositionLocalProvider(LocalContentLinkCards provides Cards(ContentLinkCardState.Card(card(public)))) {
                    seen["read:$public"] = rememberSceneContentFace(ref)
                    CompositionLocalProvider(LocalSceneEngraved provides true) { seen["engraved:$public"] = rememberSceneContentFace(ref) }
                }
            }
            CompositionLocalProvider(LocalSceneEngraved provides true, LocalContentLinkCards provides Cards(ContentLinkCardState.Unavailable(null))) {
                seen["engraved:gone"] = rememberSceneContentFace(ref)
            }
            seen["alone"] = rememberSceneContentFace(ref)
        }
        compose.waitForIdle()

        assertThat(seen["read:false"]).isEqualTo(SceneContentFace.Ready(card(false)))
        assertThat(seen["engraved:false"]).isEqualTo(SceneContentFace.Neutral)
        assertThat(seen["engraved:true"]).isEqualTo(SceneContentFace.Ready(card(true)))
        assertThat(seen["engraved:gone"]).isEqualTo(SceneContentFace.Neutral)
        assertThat(seen["alone"]).isEqualTo(SceneContentFace.Neutral)
    }

    @Test
    fun `a card shown inside the cover of another card stays neutral`() {
        var face by mutableStateOf<SceneContentFace?>(null)
        compose.setContent {
            CompositionLocalProvider(LocalContentLinkCards provides Cards(ContentLinkCardState.Card(card(true))), LocalSceneContentNested provides true) {
                face = rememberSceneContentFace(SceneContentRef(postId, PostType.POST))
            }
        }
        compose.waitForIdle()

        assertThat(face).isEqualTo(SceneContentFace.Neutral)
    }
}
