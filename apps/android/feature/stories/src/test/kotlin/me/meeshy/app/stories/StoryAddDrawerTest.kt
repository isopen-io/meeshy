package me.meeshy.app.stories

import android.content.Context
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.test.core.app.ApplicationProvider
import com.google.common.truth.Truth.assertThat
import me.meeshy.feature.stories.R
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import me.meeshy.ui.R as UiR

/**
 * La porte Média du studio monte le tiroir de la barre de saisie (#23034) : ses tuiles sont celles que la diapo sait encore
 * recevoir, un média choisi referme le tiroir avant d'ouvrir son sélecteur, et le sticker prend la place du tiroir.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "w360dp-h740dp")
class StoryAddDrawerTest {

    @get:Rule
    val compose = createComposeRule()

    private fun string(id: Int): String = ApplicationProvider.getApplicationContext<Context>().getString(id)

    private class Calls {
        val made = mutableListOf<String>()
        fun doors(camera: Boolean = true) = StoryAddDoors(
            library = { made += "library" },
            files = { made += "files" },
            camera = if (camera) ({ made += "camera" }) else null,
            stickers = { made += "stickers" },
        )
    }

    private fun show(state: StoryComposerUiState, doors: StoryAddDoors, onDone: () -> Unit) {
        compose.setContent { MeeshyTheme { StoryAddDrawer(state = state, doors = doors, onDone = onDone) } }
    }

    @Test
    fun `a fresh scene offers the photo library, the camera, the files and the sticker under the scene's title`() {
        show(StoryComposerUiState(), Calls().doors()) {}

        compose.onNodeWithText(string(R.string.composer_add_panel_scene_title)).assertIsDisplayed()
        listOf(
            UiR.string.composer_attach_photo,
            UiR.string.composer_attach_camera_tile,
            UiR.string.composer_attach_file_tile,
            UiR.string.composer_attach_sticker_tile,
        ).forEach { compose.onNodeWithText(string(it)).assertIsDisplayed() }
    }

    @Test
    fun `a chosen medium closes the drawer before its picker opens`() {
        val calls = Calls()
        show(StoryComposerUiState(), calls.doors()) { calls.made += "done" }

        compose.onNodeWithText(string(UiR.string.composer_attach_photo)).performClick()
        compose.onNodeWithText(string(UiR.string.composer_attach_file_tile)).performClick()
        compose.onNodeWithText(string(UiR.string.composer_attach_camera_tile)).performClick()

        assertThat(calls.made).containsExactly("done", "library", "done", "files", "done", "camera").inOrder()
    }

    @Test
    fun `the sticker opens its sheet in the drawer's place`() {
        val calls = Calls()
        show(StoryComposerUiState(), calls.doors()) { calls.made += "done" }

        compose.onNodeWithText(string(UiR.string.composer_attach_sticker_tile)).performClick()

        assertThat(calls.made).containsExactly("stickers")
    }

    @Test
    fun `a scene without a camera has no camera tile`() {
        show(StoryComposerUiState(), Calls().doors(camera = false)) {}

        compose.onNodeWithText(string(UiR.string.composer_attach_camera_tile)).assertDoesNotExist()
        compose.onNodeWithText(string(UiR.string.composer_attach_photo)).assertIsDisplayed()
    }

    @Test
    fun `a slide full of stickers has no sticker tile`() {
        val fresh = StoryComposerUiState()
        val full = fresh.deck.selectedSlide.copy(
            stickers = List(StorySlideDeck.MAX_STICKERS_PER_SLIDE) { StoryStickerElement(id = "s$it", emoji = "🎉") },
        )
        show(fresh.copy(deck = fresh.deck.copy(slides = listOf(full))), Calls().doors()) {}

        compose.onNodeWithText(string(UiR.string.composer_attach_sticker_tile)).assertDoesNotExist()
        compose.onNodeWithText(string(UiR.string.composer_attach_photo)).assertIsDisplayed()
    }
}
