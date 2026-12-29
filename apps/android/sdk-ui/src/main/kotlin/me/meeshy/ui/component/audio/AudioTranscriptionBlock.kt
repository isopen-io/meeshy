package me.meeshy.ui.component.audio

import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.animateContentSize
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.style.TextOverflow
import me.meeshy.sdk.model.AudioPlayerChrome
import me.meeshy.sdk.model.AudioPlayerChromePlan
import me.meeshy.sdk.model.AudioTranscriptionBlock
import me.meeshy.sdk.model.MessageTranscriptionSegment
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.motion.meeshyContentTransform
import me.meeshy.ui.theme.MeeshyMotion

/**
 * **Le bloc de transcription sous l'onde** : change d'état en fondu — le squelette devient le texte sans saut ni action de
 * l'utilisateur (ressort `rise`, 0,36 / 0,86). Chaque état est fourni par l'hôte ; [kind] vient de la loi
 * pure [AudioTranscriptionBlock].
 */
@Composable
internal fun AudioTranscriptionSlot(
    kind: AudioTranscriptionBlock.Kind,
    skeleton: @Composable () -> Unit,
    request: @Composable () -> Unit,
    transcript: @Composable () -> Unit,
) {
    val reduceMotion = LocalReduceMotion.current
    AnimatedContent(
        targetState = kind,
        transitionSpec = {
            meeshyContentTransform(
                reduceMotion,
                fadeIn(MeeshyMotion.springFor(BLOCK_RESPONSE, BLOCK_DAMPING)) togetherWith fadeOut(MeeshyMotion.springFor(BLOCK_RESPONSE, BLOCK_DAMPING)),
            )
        },
        label = "audioTranscriptionBlock",
    ) { state ->
        when (state) {
            AudioTranscriptionBlock.Kind.SKELETON -> skeleton()
            AudioTranscriptionBlock.Kind.REQUEST -> request()
            AudioTranscriptionBlock.Kind.TRANSCRIPT -> transcript()
            AudioTranscriptionBlock.Kind.NONE -> Unit
        }
    }
}

/**
 * **Le texte de la transcription selon la posture du lecteur** (iOS `transcriptionBlock` / `flatTranscriptionBlock`) :
 *  - carte : le flux karaoké de l'hôte ([cardText]) ;
 *  - bande minimale : une citation plate en italique, 2 lignes, sans geste ;
 *  - bande enrichie : le flux karaoké de segments tappables.
 * Les [segments] reçus sont ceux qui se LISENT : la langue servie par le Prisme, entière ou repliée par
 * [me.meeshy.sdk.model.VoiceTranscriptLaw]. Le dépliant vit au pied ([AudioTranscriptFoot], #26780).
 */
@Composable
internal fun AudioTranscriptionText(
    segments: List<MessageTranscriptionSegment>,
    chrome: AudioPlayerChrome,
    activeIndex: Int?,
    ink: Color,
    accent: Color,
    onSeek: ((Double) -> Unit)?,
    modifier: Modifier = Modifier,
    cardText: @Composable () -> Unit,
) {
    val plan = AudioPlayerChromePlan.plan(chrome)
    val unfolding = if (LocalReduceMotion.current) Modifier else Modifier.animateContentSize(MeeshyMotion.springFor(UNFOLD_RESPONSE, UNFOLD_DAMPING))
    when {
        !plan.rendersFlatTranscription -> Box(modifier.then(unfolding)) { cardText() }
        !plan.flatTranscriptionFollowsPlayback -> FlatQuote(segments, plan.flatTranscriptionLineLimit, ink, modifier)
        else -> AudioKaraokeFlow(
            segments = segments,
            activeIndex = activeIndex,
            accent = accent,
            ink = ink,
            onSeek = { seconds -> onSeek?.invoke(seconds) },
            modifier = modifier.then(unfolding).fillMaxWidth(),
        )
    }
}

@Composable
private fun FlatQuote(segments: List<MessageTranscriptionSegment>, lineLimit: Int?, ink: Color, modifier: Modifier) {
    val text = remember(segments) { flatTranscriptionQuote(segments.joinToString(" ") { it.text }) }
    Text(
        text = text,
        style = MaterialTheme.typography.bodySmall,
        fontStyle = FontStyle.Italic,
        color = ink.copy(alpha = QUOTE_ALPHA),
        maxLines = lineLimit ?: Int.MAX_VALUE,
        overflow = TextOverflow.Ellipsis,
        modifier = modifier.fillMaxWidth(),
    )
}

/** Habillage typographique de la transcription à plat : guillemets français, espaces insécables (iOS `flatTranscriptionQuote`). */
public fun flatTranscriptionQuote(text: String): String = "« $text »"

private const val BLOCK_RESPONSE = 0.36f
private const val BLOCK_DAMPING = 0.86f
private const val UNFOLD_RESPONSE = 0.3f
private const val UNFOLD_DAMPING = 0.8f
private const val QUOTE_ALPHA = 0.6f
