package me.meeshy.app.chat.share

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithContentDescription
import androidx.compose.ui.test.onAllNodesWithTag
import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import me.meeshy.sdk.model.share.ShareMedia
import me.meeshy.ui.theme.MeeshyPalette
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** #26812 — la tuile d'une pièce entrante porte sa vignette et le cercle de sa copie avant que la copie soit finie. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class ShareIncomingStripViewTest {
    @get:Rule
    val compose = createComposeRule()

    private val asked = mutableListOf<String?>()
    private var preparing: Map<String, StateFlow<Float?>> by mutableStateOf(emptyMap())

    private fun copying(vararg keys: String): Map<String, StateFlow<Float?>> = keys.associateWith { MutableStateFlow<Float?>(0.4f) }

    private fun show(vararg keys: String, thumbnailOf: (String?) -> ImageBitmap? = { null }) {
        val media = keys.map { ShareMedia(id = it, mimeType = "image/jpeg", bytes = null) }
        compose.setContent {
            MeeshyTheme {
                ShareIncomingStripView(
                    media = media,
                    fittingCount = media.size,
                    accentColor = MeeshyPalette.Indigo500,
                    thumbnailLoader = { piece, _ -> asked += piece.id; thumbnailOf(piece.id) },
                    actions = ShareIncomingStripActions(onRemove = {}, onMove = { _, _ -> }),
                    preparing = preparing,
                )
            }
        }
    }

    @Test
    fun `a piece still being copied carries a ring and says so, a ready one does not`() {
        preparing = copying("incoming:0")
        show("incoming:0", "incoming:1")

        compose.onAllNodesWithTag(ShareIncomingCopyTestTag, useUnmergedTree = true).assertCountEquals(1)
        compose.onAllNodesWithContentDescription("being prepared", substring = true).assertCountEquals(1)

        preparing = emptyMap()
        compose.waitForIdle()

        compose.onAllNodesWithTag(ShareIncomingCopyTestTag, useUnmergedTree = true).assertCountEquals(0)
        compose.onAllNodesWithContentDescription("being prepared", substring = true).assertCountEquals(0)
    }

    @Test
    fun `the thumbnail is asked before the copy ends, and again from the copy only when the source gave none`() {
        preparing = copying("incoming:0", "incoming:1")
        show("incoming:0", "incoming:1") { id -> if (id == "incoming:0") ImageBitmap(4, 4) else null }
        compose.waitForIdle()
        assertThat(asked).containsExactly("incoming:0", "incoming:1")

        preparing = emptyMap()
        compose.waitForIdle()

        assertThat(asked).containsExactly("incoming:0", "incoming:1", "incoming:1")
    }
}
