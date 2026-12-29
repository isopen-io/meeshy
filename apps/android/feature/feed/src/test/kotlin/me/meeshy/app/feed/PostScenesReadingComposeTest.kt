package me.meeshy.app.feed

import androidx.compose.foundation.layout.Box
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.test.junit4.createComposeRule
import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.MosaicLayoutMode
import me.meeshy.sdk.model.StoryItem
import me.meeshy.sdk.model.contentcard.ContentCard
import me.meeshy.sdk.model.scene.SceneContentRef
import me.meeshy.ui.story.LocalSceneCardReading
import me.meeshy.ui.story.LocalSceneOpenings
import me.meeshy.ui.story.SceneOpenings
import me.meeshy.ui.story.SceneReading
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * #25072, #26806 — COMPTER n'est pas OUVRIR : la page montrée d'un post ouvre ses liens et ses cartes, une tuile de mosaïque
 * compte les cartes qu'elle montre et laisse son toucher mener au plein écran.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "w360dp-h800dp-xhdpi")
class PostScenesReadingComposeTest {

    @get:Rule
    val compose = createComposeRule()

    private object Doors : SceneOpenings {
        override fun openLink(url: String) = Unit
        override fun openPublication(ref: SceneContentRef, card: ContentCard) = Unit
        override fun openProfile(userId: String) = Unit
        override fun publicationShown(postId: String) = Unit
    }

    private val readings = mutableMapOf<String, SceneReading?>()
    private val card: ReelSceneRenderer = { item, _, _, _, modifier -> readings[item.id] = LocalSceneCardReading.current; Box(modifier) }

    private fun show(layout: MosaicLayoutMode, openings: SceneOpenings?) {
        val post = feedPostPresentation(id = "p1").copy(
            scenes = FeedPostScenes(items = listOf("a", "b").map { StoryItem(id = it) }, layout = layout, accentHex = "6366F1"),
        )
        compose.setContent {
            CompositionLocalProvider(LocalPostSceneCardRenderer provides card, LocalSceneOpenings provides openings) {
                FeedPostCardMediaSlot(post = post, onImageTap = {}, onOpenPost = {})
            }
        }
        compose.waitForIdle()
    }

    @Test
    fun `the page shown opens what it carries`() {
        show(MosaicLayoutMode.CAROUSEL, Doors)
        assertThat(readings["a"]).isEqualTo(SceneReading(Doors, opens = true, isOnScreen = true))
    }

    @Test
    fun `a tile counts without opening`() {
        show(MosaicLayoutMode.WAVE, Doors)
        assertThat(readings.values.toSet()).containsExactly(SceneReading(Doors, opens = false, isOnScreen = true))
    }

    @Test
    fun `outside the application, nothing is read`() {
        show(MosaicLayoutMode.CAROUSEL, openings = null)
        assertThat(readings["a"]).isNull()
        assertThat(readings).containsKey("a")
    }
}
