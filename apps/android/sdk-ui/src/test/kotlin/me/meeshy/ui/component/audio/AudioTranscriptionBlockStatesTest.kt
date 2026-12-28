package me.meeshy.ui.component.audio

import androidx.compose.material3.Text
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.performClick
import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.AudioPlayerChrome
import me.meeshy.sdk.model.AudioTranscriptionBlock
import me.meeshy.sdk.model.MessageTranscriptionSegment
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class AudioTranscriptionBlockStatesTest {

    @get:Rule
    val compose = createComposeRule()

    private fun words(count: Int) = List(count) { MessageTranscriptionSegment(text = "m$it", startTime = it.toDouble(), endTime = it + 1.0) }

    @Test
    fun `chaque etat montre sa vue et seulement elle`() {
        compose.setContent {
            MeeshyTheme {
                AudioTranscriptionSlot(
                    kind = AudioTranscriptionBlock.Kind.REQUEST,
                    skeleton = { Text("squelette") },
                    request = { Text("demande") },
                    transcript = { Text("texte") },
                )
            }
        }

        compose.onNodeWithText("demande").assertIsDisplayed()
        compose.onNodeWithText("squelette").assertDoesNotExist()
        compose.onNodeWithText("texte").assertDoesNotExist()
    }

    @Test
    fun `la bande minimale cite le texte a plat sans geste`() {
        compose.setContent {
            MeeshyTheme {
                AudioTranscriptionText(
                    segments = listOf(MessageTranscriptionSegment(text = "bonjour le monde")),
                    chrome = AudioPlayerChrome.FlatMinimal,
                    activeIndex = null,
                    ink = Color.White,
                    accent = Color.Red,
                    onSeek = null,
                    cardText = { Text("carte") },
                )
            }
        }

        compose.onNodeWithText(flatTranscriptionQuote("bonjour le monde")).assertIsDisplayed()
        compose.onNodeWithText("carte").assertDoesNotExist()
    }

    @Test
    fun `la bande enrichie rend tous les segments recus, sans Voir plus ecrit`() {
        compose.setContent {
            MeeshyTheme {
                AudioTranscriptionText(
                    segments = words(45),
                    chrome = AudioPlayerChrome.FlatFocused,
                    activeIndex = null,
                    ink = Color.White,
                    accent = Color.Red,
                    onSeek = null,
                    cardText = { Text("carte") },
                )
            }
        }

        compose.onNodeWithText("m44", substring = true).assertExists()
        compose.onNodeWithText("See more", substring = true, ignoreCase = true).assertDoesNotExist()
        compose.onNodeWithText("carte").assertDoesNotExist()
    }

    @Test
    fun `la bande enrichie place la lecture sur le segment touche`() {
        val sought = mutableListOf<Double>()
        compose.setContent {
            MeeshyTheme {
                AudioTranscriptionText(
                    segments = words(45),
                    chrome = AudioPlayerChrome.FlatFocused,
                    activeIndex = 2,
                    ink = Color.White,
                    accent = Color.Red,
                    onSeek = { sought += it },
                    cardText = {},
                )
            }
        }

        compose.onNodeWithText("m12 ").performClick()

        assertThat(sought).containsExactly(12.0)
    }

    @Test
    fun `la carte rend le texte de l'hote`() {
        compose.setContent {
            MeeshyTheme {
                AudioTranscriptionText(
                    segments = words(3),
                    chrome = AudioPlayerChrome.Card,
                    activeIndex = null,
                    ink = Color.White,
                    accent = Color.Red,
                    onSeek = null,
                    cardText = { Text("carte") },
                )
            }
        }

        compose.onNodeWithText("carte").assertIsDisplayed()
        compose.onNodeWithText("m0", substring = true).assertDoesNotExist()
    }
}
