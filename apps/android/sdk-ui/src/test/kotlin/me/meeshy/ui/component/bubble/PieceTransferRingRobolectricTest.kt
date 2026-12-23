package me.meeshy.ui.component.bubble

import androidx.compose.foundation.layout.Box
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.createComposeRule
import kotlinx.coroutines.flow.MutableStateFlow
import me.meeshy.sdk.model.media.MediaUploadProgress
import me.meeshy.sdk.model.piece.PieceBadge
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** #25140 : l'état d'un envoi se lit SUR la pièce, par la même loi que le téléchargement. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class PieceTransferRingRobolectricTest {

    @get:Rule
    val compose = createComposeRule()

    private val ledger = MutableStateFlow<Map<String, MediaUploadProgress>>(emptyMap())

    private fun withLedger(content: @androidx.compose.runtime.Composable () -> Unit) = compose.setContent {
        MeeshyTheme {
            CompositionLocalProvider(LocalUploadProgress provides BubbleUploadProgress(ledger) { false }) {
                Box { content() }
            }
        }
    }

    private fun sending(percent: Int) = hasContentDescription("Sending, $percent%")

    @Test
    fun `l'anneau d'un envoi dit son pourcentage et ses octets`() {
        compose.setContent {
            MeeshyTheme { PieceTransferRing(PieceBadge.Uploading(5_000_000, 20_000_000)) }
        }

        compose.onNode(sending(25)).assertExists()
        compose.onNode(hasText("MB", substring = true), useUnmergedTree = true).assertExists()
    }

    @Test
    fun `un telechargement dit son propre mot, pas celui de l'envoi`() {
        compose.setContent {
            MeeshyTheme { PieceTransferRing(PieceBadge.Downloading(40, receivedBytes = 400_000, totalBytes = 1_000_000)) }
        }

        compose.onNode(hasContentDescription("Downloading 40%")).assertExists()
        compose.onNode(sending(40)).assertDoesNotExist()
    }

    @Test
    fun `un badge sans transfert en vol ne dessine rien`() {
        compose.setContent {
            MeeshyTheme { PieceTransferRing(PieceBadge.Idle(10_000)) }
        }

        compose.onNode(hasContentDescription("Sending, 0%")).assertDoesNotExist()
        compose.onNode(hasText("MB", substring = true), useUnmergedTree = true).assertDoesNotExist()
    }

    @Test
    fun `la tuile suit SA piece dans le registre et pas celle d'un autre envoi`() {
        ledger.value = mapOf(
            "cmid-a" to MediaUploadProgress.Uploading(10, 100),
            "cmid-b" to MediaUploadProgress.Uploading(90, 100),
        )
        withLedger { Box { PieceUploadOverlay("cmid-a") } }

        compose.onNode(sending(10)).assertExists()
        compose.onNode(sending(90)).assertDoesNotExist()

        ledger.value = ledger.value + ("cmid-a" to MediaUploadProgress.Uploading(11, 100))
        compose.waitForIdle()
        compose.onNode(sending(11)).assertExists()
    }

    @Test
    fun `l'anneau s'efface quand le registre oublie la piece`() {
        ledger.value = mapOf("cmid-a" to MediaUploadProgress.Uploading(50, 100))
        withLedger { Box { PieceUploadOverlay("cmid-a") } }
        compose.onNode(sending(50)).assertExists()

        ledger.value = emptyMap()
        compose.waitForIdle()
        compose.onNode(sending(50)).assertDoesNotExist()
    }

    @Test
    fun `hors d'un ecran de conversation une tuile ne montre aucun envoi`() {
        compose.setContent {
            MeeshyTheme { Box { PieceUploadOverlay("cmid-a") } }
        }

        compose.onNode(sending(0)).assertDoesNotExist()
    }

    @Test
    fun `une video qui part montre l'anneau d'envoi sur son poster`() {
        ledger.value = mapOf("cmid-v" to MediaUploadProgress.Uploading(60, 100))
        val video = BubbleVideo(attachmentId = "cmid-v", url = "file:///data/clip.mp4", isOnDevice = true)
        withLedger { Box { VideoStateBadge(video = video, badge = PieceBadge.None) } }

        compose.onNode(sending(60)).assertExists()
    }

    @Test
    fun `une video locale qui ne part pas garde sa face lecture`() {
        val video = BubbleVideo(attachmentId = "cmid-v", url = "file:///data/clip.mp4", isOnDevice = true)
        withLedger { Box { VideoStateBadge(video = video, badge = PieceBadge.None) } }

        compose.onNode(hasContentDescription("Sending, 0%")).assertDoesNotExist()
    }

    @Test
    fun `la rangee d'un fichier qui part dit son envoi a TalkBack`() {
        ledger.value = mapOf("cmid-f" to MediaUploadProgress.Uploading(30, 100))
        val file = BubbleFile(attachmentId = "cmid-f", name = "report.pdf", sizeBytes = 100, url = "file:///data/report.pdf", isOnDevice = true)
        withLedger { BubbleFileRow(file = file, onColor = Color.Black, onClick = {}) }

        compose.onNode(SemanticsMatcher.expectValue(SemanticsProperties.StateDescription, "Sending, 30%")).assertExists()
    }

    @Test
    fun `la rangee d'un fichier distant n'annonce aucun envoi`() {
        val file = BubbleFile(attachmentId = "srv-f", name = "report.pdf", sizeBytes = 100, url = "https://x/report.pdf")
        withLedger { BubbleFileRow(file = file, onColor = Color.Black, onClick = {}) }

        compose.onNode(SemanticsMatcher.keyIsDefined(SemanticsProperties.StateDescription)).assertDoesNotExist()
    }
}
