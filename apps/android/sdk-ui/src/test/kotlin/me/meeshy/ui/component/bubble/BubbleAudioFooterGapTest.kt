package me.meeshy.ui.component.bubble

import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.unit.dp
import com.google.common.truth.Truth.assertWithMessage
import me.meeshy.sdk.model.media.AudioPresentation
import me.meeshy.sdk.model.waveform.AudioProgressRing
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * Sans transcription, le pied de la bulle suit directement la rangée du lecteur (iOS `AudioPlayerView` sans
 * `transcriptionBlock`, #21934) : aucune place n'est gardée pour un bloc absent, à la seule réserve du pourcentage près.
 * Le témoin passe par la bulle entière, pour que la place gardée par un hôte, quel qu'il soit, rougisse.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class BubbleAudioFooterGapTest {

    @get:Rule
    val compose = createComposeRule()

    private fun bubble(audio: BubbleAudio?, text: String = "") = BubbleContent(
        messageId = "m-1",
        text = text,
        isOutgoing = false,
        isTranslated = false,
        originalText = null,
        senderName = null,
        showSenderName = false,
        isEdited = false,
        isDeleted = false,
        createdAtIso = "2026-12-05T10:35:00Z",
        deliveryStatus = DeliveryStatus.Sent,
        isPending = false,
        audios = listOfNotNull(audio),
    )

    private fun audio(presentation: AudioPresentation, fileName: String? = null) = BubbleAudio(
        attachmentId = "a-1",
        url = "file:///data/a-1.m4a",
        durationSeconds = 3,
        presentation = presentation,
        fileName = fileName,
    )

    private fun subtree(tag: String) = compose.onNodeWithTag(tag, useUnmergedTree = true).fetchSemanticsNode().let { root ->
        generateSequence(listOf(root)) { level -> level.flatMap { it.children }.takeIf { it.isNotEmpty() } }.flatten().toList()
    }

    /** L'heure du pied : la plus basse des heures de la bulle (le lecteur écrit aussi des durées). */
    private fun clockTop(tag: String) = subtree(tag)
        .filter { node -> node.config.getOrNull(SemanticsProperties.Text).orEmpty().any { CLOCK.matches(it.text) } }
        .maxOf { it.boundsInRoot.top }

    /**
     * Sous le disque, la bulle n'empile que la réserve du pourcentage (iOS `percentDepth`), le rembourrage bas du corps
     * et l'écart corps-pied ; l'heure se pose ensuite dans sa rangée de 22 dp. Tout le reste est une place gardée.
     */
    private fun assertTight(presentation: AudioPresentation, fileName: String? = null) {
        compose.setContent {
            MeeshyTheme { MessageBubble(content = bubble(audio(presentation, fileName)), modifier = Modifier.testTag(AUDIO)) }
        }
        compose.waitForIdle()
        val disc = subtree(AUDIO).first { node ->
            node.config.getOrNull(SemanticsProperties.ContentDescription).orEmpty().any { it == "Play audio" }
        }
        val expected = AudioProgressRing.OUTSET_DP + AudioProgressRing.BELOW_LABEL_GAP_DP + AudioProgressRing.BELOW_LABEL_HEIGHT_DP +
            MeeshySpacing.smPlus.value + MeeshySpacing.xs.value + FOOTER_CLOCK_INSET_DP
        val gap = with(compose.density) { (clockTop(AUDIO) - disc.boundsInRoot.bottom).toDp().value }
        assertWithMessage("vide sous le disque du lecteur $presentation").that(gap).isAtMost(expected)
    }

    @Test fun `le pied d'un talkie suit directement son lecteur`() = assertTight(AudioPresentation.TALKIE)

    @Test fun `le pied d'un vocal sans transcription suit directement son lecteur`() = assertTight(AudioPresentation.VOICE)

    @Test fun `le pied d'un fichier audio suit directement son lecteur`() = assertTight(AudioPresentation.FILE, "reunion-equipe.m4a")

    private companion object {
        val CLOCK = Regex("""\d{1,2}[:h.]\d{2}""")
        const val FOOTER_CLOCK_INSET_DP = 1f
        const val AUDIO = "bulle-audio"
    }
}
