package me.meeshy.ui.story

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.assertHasClickAction
import androidx.compose.ui.test.assertHasNoClickAction
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.performClick
import androidx.compose.ui.unit.dp
import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.PostType
import me.meeshy.sdk.model.contentcard.ContentCard
import me.meeshy.sdk.model.contentcard.ContentCardAuthor
import me.meeshy.sdk.model.contentcard.ContentCardStats
import me.meeshy.sdk.model.scene.SceneContentFace
import me.meeshy.sdk.model.scene.SceneContentRef
import me.meeshy.sdk.model.scene.SceneOpening
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** #25072, #26805, #26806 — un objet d'une scène lue ouvre par son chemin, et COMPTER n'est pas OUVRIR. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "en")
class SceneOpeningsRobolectricTest {

    @get:Rule
    val compose = createComposeRule()

    private val postId = "66f0c0ffee0000000000beef"
    private val ref = SceneContentRef(postId, PostType.POST)
    private val card = ContentCard(
        postId = postId, type = PostType.POST, author = ContentCardAuthor(id = "u2", name = "Béa", avatarUrl = null), text = "Au marché",
        moodEmoji = null, media = null,
        stats = ContentCardStats(views = 12, likes = 5, comments = 1, bookmarks = 0, isBookmarkedByMe = false, isLikedByMe = false, isViewedByMe = null),
        createdAtIso = null,
    )
    private val publication = SceneOpening.Publication(ref, "https://meeshy.me/post/$postId")

    private class Doors : SceneOpenings {
        val opened = mutableListOf<String>()
        val counted = mutableListOf<String>()
        override fun openLink(url: String) { opened += "link:$url" }
        override fun openPublication(ref: SceneContentRef, card: ContentCard) { opened += "card:${card.postId}" }
        override fun openProfile(userId: String) { opened += "profile:$userId" }
        override fun publicationShown(postId: String) { counted += postId }
    }

    private val doors = Doors()

    private fun show(opening: SceneOpening, face: SceneContentFace? = null) = compose.setContent {
        MeeshyTheme { Box(Modifier.sceneOpening(opening, doors, face).size(20.dp)) }
    }

    @Test
    fun `a link opens its address, and TalkBack says where it leads`() {
        show(SceneOpening.Link("https://exemple.fr/menu", "Le menu"))

        compose.onNodeWithContentDescription("Le menu").assertHasClickAction().performClick()

        assertThat(doors.opened).containsExactly("link:https://exemple.fr/menu")
    }

    @Test
    fun `a mention opens the profile of the person, whatever its words`() {
        show(SceneOpening.Profile("u1", "ma Léa"))

        compose.onNodeWithContentDescription("ma Léa").performClick()

        assertThat(doors.opened).containsExactly("profile:u1")
    }

    @Test
    fun `a read card opens its publication and is said in one sentence`() {
        show(publication, SceneContentFace.Ready(card))

        compose.onNodeWithContentDescription("Post by Béa", substring = true).performClick()

        assertThat(doors.opened).containsExactly("card:$postId")
    }

    @Test
    fun `an unavailable card says so and opens nothing`() {
        show(publication, SceneContentFace.Unavailable)

        compose.onNodeWithContentDescription("This content is no longer available").assertHasNoClickAction()

        assertThat(doors.open(publication, SceneContentFace.Unavailable)).isFalse()
        assertThat(doors.opened).isEmpty()
    }

    @Test
    fun `a card shown in a thumbnail counts, though it opens nothing`() {
        compose.setContent {
            MeeshyTheme { Box(Modifier.countsPublication(SceneContentFace.Ready(card), SceneReading(doors, opens = false)).size(40.dp)) }
        }
        compose.waitForIdle()

        assertThat(doors.counted).containsExactly(postId)
        assertThat(doors.opened).isEmpty()
    }

    @Test
    fun `no reading, a neighbour page, or a place out of the window counts nothing`() {
        var case by mutableStateOf(0)
        compose.setContent {
            MeeshyTheme {
                val ready = SceneContentFace.Ready(card)
                when (case) {
                    0 -> Box(Modifier.countsPublication(ready, null).size(40.dp))
                    1 -> Box(Modifier.countsPublication(ready, SceneReading(doors, isOnScreen = false)).size(40.dp))
                    2 -> Box(Modifier.offset(x = 5_000.dp).countsPublication(ready, SceneReading(doors)).size(40.dp))
                    3 -> Box(Modifier.countsPublication(SceneContentFace.Neutral, SceneReading(doors)).size(40.dp))
                    else -> Box(Modifier.countsPublication(SceneContentFace.Unavailable, SceneReading(doors)).size(40.dp))
                }
            }
        }
        (0..4).forEach { case = it; compose.waitForIdle() }

        assertThat(doors.counted).isEmpty()
    }

    @Test
    fun `a card read again, then brought back on screen, counts once`() {
        var face by mutableStateOf<SceneContentFace>(SceneContentFace.Neutral)
        var onScreen by mutableStateOf(true)
        compose.setContent {
            MeeshyTheme { Box(Modifier.countsPublication(face, SceneReading(doors, isOnScreen = onScreen)).size(40.dp)) }
        }
        compose.runOnIdle { face = SceneContentFace.Ready(card) }
        compose.runOnIdle { onScreen = false }
        compose.runOnIdle { onScreen = true }
        compose.runOnIdle { face = SceneContentFace.Ready(card.copy(text = "Au marché, relu")) }
        compose.waitForIdle()

        assertThat(doors.counted).containsExactly(postId)
        compose.onAllNodesWithTag(SCENE_OPENING_TAG).assertCountEquals(0)
    }
}
