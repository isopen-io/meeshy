package me.meeshy.ui.component.audio

import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import me.meeshy.ui.R
import me.meeshy.ui.component.kit.MeeshyTranslationSheetMetrics
import me.meeshy.ui.theme.MeeshyFontSize

/**
 * La voix traduite qu'on entend (#26429, loi 7). [author] : son prénom, dit quand sa voix est clonée ; jamais pour une voix
 * de synthèse, qui ne passe pas pour la sienne. Jumeau iOS : `HeardVoice`.
 */
internal data class HeardVoice(val language: String, val isCloned: Boolean, val author: String?) {
    companion object {
        /** `null` : rien ne joue, ou c'est la voix de l'auteur. */
        fun of(isPlaying: Boolean, isTranslated: Boolean, language: String?, isCloned: Boolean, authorName: String?): HeardVoice? {
            if (!isPlaying || !isTranslated || language.isNullOrBlank()) return null
            val firstName = authorName?.trim()?.split(WHITESPACE)?.firstOrNull()?.takeIf { it.isNotEmpty() }
            return HeardVoice(language, isCloned, firstName.takeIf { isCloned })
        }

        private val WHITESPACE = Regex("\\s+")
    }
}

/** « Voix clonée de Lucía, en français », ou « Voix de synthèse, en français », là où on l'écoute et tant qu'elle joue. */
@Composable
internal fun VoiceOriginCaption(voice: HeardVoice?, color: Color, modifier: Modifier = Modifier, textAlign: TextAlign = TextAlign.Start) {
    if (voice == null) return
    val language = MeeshyTranslationSheetMetrics.spokenLanguage(voice.language, LocalConfiguration.current.locales[0])
    Text(
        text = when {
            !voice.isCloned -> stringResource(R.string.audio_voice_synthetic, language)
            voice.author == null -> stringResource(R.string.audio_voice_cloned, language)
            else -> stringResource(R.string.audio_voice_cloned_of, voice.author, language)
        },
        color = color,
        fontSize = MeeshyFontSize.footnote,
        fontWeight = FontWeight.Medium,
        textAlign = textAlign,
        modifier = modifier.testTag(VOICE_ORIGIN_TAG),
    )
}

internal const val VOICE_ORIGIN_TAG: String = "voice-origin"
