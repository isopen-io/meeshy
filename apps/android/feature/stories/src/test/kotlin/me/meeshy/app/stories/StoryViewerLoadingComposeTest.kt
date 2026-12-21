package me.meeshy.app.stories

import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithContentDescription
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.performClick
import androidx.test.core.app.ApplicationProvider
import com.google.common.truth.Truth.assertThat
import me.meeshy.feature.stories.R
import me.meeshy.sdk.model.story.StoryLoadingOverlayPolicy
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * L'attente du lecteur avant sa première story, comme iOS (`StoryViewerContainer.loadingOverlay`) : « Chargement… »
 * et une croix pour sortir. Mais la relecture de Room répond en quelques millisecondes : rien ne s'affiche pendant la
 * grâce du lecteur ([StoryLoadingOverlayPolicy.SPINNER_GRACE_MS]), sinon un spinner clignote à chaque ouverture
 * alors que la story est déjà en cache.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "w360dp-h740dp")
class StoryViewerLoadingComposeTest {

    @get:Rule
    val compose = createComposeRule()

    private val loading: String =
        ApplicationProvider.getApplicationContext<android.content.Context>().getString(R.string.stories_viewer_loading)
    private val close: String =
        ApplicationProvider.getApplicationContext<android.content.Context>().getString(me.meeshy.ui.R.string.fullscreen_close)

    @Test
    fun `pendant la grace, ni texte ni croix ne clignotent`() {
        compose.mainClock.autoAdvance = false
        compose.setContent { StoryViewerLoading(onClose = {}) }
        compose.mainClock.advanceTimeBy(StoryLoadingOverlayPolicy.SPINNER_GRACE_MS / 2)
        compose.onAllNodesWithText(loading).assertCountEquals(0)
        compose.onAllNodesWithContentDescription(close).assertCountEquals(0)
    }

    @Test
    fun `apres la grace, le lecteur dit qu'il charge et offre de sortir`() {
        var closed = 0
        compose.mainClock.autoAdvance = false
        compose.setContent { StoryViewerLoading(onClose = { closed++ }) }
        compose.mainClock.advanceTimeBy(StoryLoadingOverlayPolicy.SPINNER_GRACE_MS + 50)
        compose.onAllNodesWithText(loading).assertCountEquals(1)
        compose.onNodeWithContentDescription(close).performClick()
        assertThat(closed).isEqualTo(1)
    }
}
