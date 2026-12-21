package me.meeshy.app.stories

import android.content.Context
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.test.getUnclippedBoundsInRoot
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.unit.dp
import androidx.test.core.app.ApplicationProvider
import com.google.common.truth.Truth.assertThat
import me.meeshy.feature.stories.R
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * #23057 : le son se choisit sur UNE page — « Créer un son » en tête, la bibliothèque dessous, les fichiers derrière
 * « Parcourir… » dans l'en-tête de la bibliothèque. Plus de page à part pour la bibliothèque.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "w360dp-h740dp")
class StorySoundSourcesPageTest {

    @get:Rule
    val compose = createComposeRule()

    private fun string(id: Int): String = ApplicationProvider.getApplicationContext<Context>().getString(id)

    private fun show(onRecord: () -> Unit = {}, onFiles: () -> Unit = {}) {
        compose.setContent {
            MeeshyTheme {
                StorySoundSources(
                    onRecord = onRecord,
                    onFiles = onFiles,
                    library = { browse ->
                        Box(Modifier.fillMaxWidth().height(120.dp).testTag(LIBRARY)) { browse() }
                    },
                )
            }
        }
        compose.waitForIdle()
    }

    @Test
    fun `record comes first, the library lies below it on the same page`() {
        show()

        val record = compose.onNodeWithText(string(R.string.story_sound_sheet_source_record)).getUnclippedBoundsInRoot()
        val library = compose.onNodeWithTag(LIBRARY).getUnclippedBoundsInRoot()
        assertThat(record.bottom.value).isAtMost(library.top.value + 0.5f)
    }

    @Test
    fun `browse sits in the library and opens the files`() {
        var files = 0
        show(onFiles = { files++ })

        compose.onNodeWithText(string(R.string.story_sound_sheet_browse)).performClick()

        assertThat(files).isEqualTo(1)
    }

    @Test
    fun `record starts the microphone, it never opens the files`() {
        var recorded = 0
        var files = 0
        show(onRecord = { recorded++ }, onFiles = { files++ })

        compose.onNodeWithText(string(R.string.story_sound_sheet_source_record)).performClick()

        assertThat(recorded).isEqualTo(1)
        assertThat(files).isEqualTo(0)
    }

    private companion object {
        const val LIBRARY = "library"
    }
}
