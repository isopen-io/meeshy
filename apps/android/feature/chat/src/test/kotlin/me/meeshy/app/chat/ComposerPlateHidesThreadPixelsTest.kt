package me.meeshy.app.chat

import android.graphics.Bitmap
import android.view.ViewGroup
import androidx.activity.ComponentActivity
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.unit.dp
import com.google.common.truth.Truth.assertThat
import com.google.common.truth.Truth.assertWithMessage
import me.meeshy.feature.chat.R
import me.meeshy.sdk.composer.ComposerAffordances
import me.meeshy.sdk.composer.SlowModeState
import me.meeshy.ui.R as UiR
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.component.chrome.LocalGlassScene
import me.meeshy.ui.component.chrome.MeeshyBackground
import me.meeshy.ui.component.chrome.glassScene
import me.meeshy.ui.component.chrome.rememberGlassScene
import me.meeshy.testsupport.hardwareShot
import me.meeshy.ui.theme.MeeshyAdaptiveColors
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * Rien du fil ne se lit à travers le panneau d'ajout (#26168) : ni sous la zone de saisie, ni sous les onglets, ni en plein
 * écran, en clair comme en sombre. Des traits contrastés, fins comme des lettres, passent derrière ; pas un pixel ne change.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "w411dp-h891dp-mdpi")
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class ComposerPlateHidesThreadPixelsTest {

    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()

    private var letters by mutableStateOf(false)

    private val everything = ComposerAffordances(
        canSendText = true, canSendImages = true, canSendFiles = true, canSendVideos = true,
        canSendAudios = true, canSendLocations = true, canSendLinks = true,
    )

    private fun string(id: Int): String = RuntimeEnvironment.getApplication().getString(id)

    @Composable
    private fun Thread(dark: Boolean, modifier: Modifier) {
        Canvas(modifier.fillMaxSize()) {
            if (!letters) return@Canvas
            val ink = if (dark) Color.White else Color.Black
            generateSequence(0f) { it + 6f }.takeWhile { it < size.width }.forEach { drawRect(ink, Offset(it, 0f), Size(3f, size.height)) }
        }
    }

    private fun openPanel(dark: Boolean) {
        compose.setContent {
            MeeshyTheme(darkTheme = dark) {
                CompositionLocalProvider(LocalReduceMotion provides true) {
                    MeeshyBackground {
                        val scene = rememberGlassScene(motion = { 0f })
                        Thread(dark, Modifier.glassScene(scene))
                        CompositionLocalProvider(LocalGlassScene provides scene) {
                            Box(Modifier.fillMaxSize(), contentAlignment = Alignment.BottomCenter) {
                                ChatComposer(
                                    draft = "", draftRevision = 0, canSend = false, isEditing = false,
                                    affordances = everything, slowMode = SlowModeState.UNTHROTTLED, replyBanner = null,
                                    clipboardContent = null, languageCode = "fr", accentColor = Color.Blue,
                                    onDraftChange = {}, onPickLanguage = {}, onSend = {}, onCancelEdit = {},
                                    onCancelReply = {}, onRemoveClipboard = {}, onPickFile = { _, _, _ -> },
                                    pollPage = { _, _ -> }, panelLink = ComposerPanelHostLink(),
                                )
                            }
                        }
                    }
                }
            }
        }
        compose.onNodeWithContentDescription(string(R.string.chat_attach_open), substring = true).performClick()
        compose.waitForIdle()
        val isTab = SemanticsMatcher.expectValue(SemanticsProperties.Role, Role.Tab)
        compose.onNode(hasContentDescription(string(UiR.string.poll_tile)) and isTab).performClick()
        compose.waitForIdle()
    }

    private fun toFullScreen() {
        compose.onNodeWithContentDescription(string(R.string.composer_panel_handle_label)).performTouchInput {
            down(center)
            repeat(20) { moveBy(Offset(0f, (-40).dp.toPx()), delayMillis = 16) }
            advanceEventTime(300)
            up()
        }
        compose.waitForIdle()
    }

    private fun shot(): Bitmap {
        compose.waitForIdle()
        return compose.runOnUiThread {
            hardwareShot(compose.activity.findViewById<ViewGroup>(android.R.id.content).getChildAt(0))
        }
    }

    /** Les pixels de la plaque, coins arrondis exclus, que le fil change en passant derrière. */
    private fun changedByTheThread(): Int {
        val plate = compose.onNodeWithTag(COMPOSER_PLATE_TAG, useUnmergedTree = true).fetchSemanticsNode().boundsInRoot
        val inset = 26
        val without = shot()
        letters = true
        compose.waitForIdle()
        val with = shot()
        letters = false
        compose.waitForIdle()
        assertWithMessage("le fil passe bien derrière").that(with.sameAs(without)).isFalse()
        val rows = plate.top.toInt() + inset until plate.bottom.toInt() - inset
        val columns = plate.left.toInt() + 2 until plate.right.toInt() - 2
        return rows.sumOf { y -> columns.count { x -> with.getPixel(x, y) != without.getPixel(x, y) } }
    }

    @Test
    fun `en clair, le fil ne change pas un pixel du panneau, zone de saisie et onglets compris`() {
        openPanel(dark = false)
        assertThat(changedByTheThread()).isEqualTo(0)
    }

    @Test
    fun `en sombre, le fil ne change pas un pixel du panneau, zone de saisie et onglets compris`() {
        openPanel(dark = true)
        assertThat(changedByTheThread()).isEqualTo(0)
    }

    @Test
    fun `en plein écran, le fil ne change pas un pixel du panneau, en clair`() {
        openPanel(dark = false)
        toFullScreen()
        assertThat(changedByTheThread()).isEqualTo(0)
    }

    @Test
    fun `en plein écran, le fil ne change pas un pixel du panneau, en sombre`() {
        openPanel(dark = true)
        toFullScreen()
        assertThat(changedByTheThread()).isEqualTo(0)
    }

    /** Un rectangle pâle se voyait à l'intérieur du panneau : l'ombre de la plaque, vue à travers elle. */
    @Test
    fun `le fond est d'un seul tenant, à la couleur de surface du thème, sans rectangle pâle`() {
        openPanel(dark = false)
        toFullScreen()
        val plate = compose.onNodeWithTag(COMPOSER_PLATE_TAG, useUnmergedTree = true).fetchSemanticsNode().boundsInRoot
        val picture = shot()
        val middle = (plate.top.toInt() + plate.bottom.toInt()) / 2
        val colors = (plate.left.toInt() + 2 until plate.right.toInt() - 2).map { picture.getPixel(it, middle) }.toSet()
        assertThat(colors).containsExactly(MeeshyAdaptiveColors.backgroundSecondary(false).toArgb())
    }
}
