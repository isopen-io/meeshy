package me.meeshy.ui.component.audio

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import me.meeshy.sdk.lang.LanguageCodeNormalizer
import me.meeshy.sdk.model.ComposerLanguage
import me.meeshy.ui.R
import me.meeshy.ui.accessibility.MeeshyMinTapTarget
import me.meeshy.ui.accessibility.decorative
import me.meeshy.ui.component.kit.MeeshyTranslationSheetMetrics
import me.meeshy.ui.component.kit.rememberTranslationMarkWords
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshyIconSize
import me.meeshy.ui.theme.MeeshySpacing

/** Le dépliant d'une transcription longue : le même bouton déplie et replie. */
internal class TranscriptUnfolding(val isUnfolded: Boolean, val toggle: () -> Unit)

/**
 * **Le pied d'une transcription** (#26780, iOS `AudioTranscriptFoot`) : à gauche le drapeau de chaque langue du vocal, à
 * l'angle droit le dépliant d'une transcription longue. Dessinés bas, ils se touchent sur 48 dp : Compose étend de
 * lui-même la cible d'un nœud cliquable au-delà de son dessin, sans pousser la rangée.
 */
@Composable
internal fun AudioTranscriptFoot(
    languages: List<String>,
    heardLanguage: String?,
    unfolding: TranscriptUnfolding?,
    ink: Color,
    accent: Color,
    onSelect: (String) -> Unit,
    modifier: Modifier = Modifier,
) {
    Row(
        modifier = modifier.fillMaxWidth(),
        verticalAlignment = Alignment.Bottom,
        horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.sm),
    ) {
        if (languages.isEmpty()) {
            Spacer(Modifier.weight(1f))
        } else {
            LanguageFlags(languages, heardLanguage, ink, accent, onSelect, Modifier.weight(1f))
        }
        unfolding?.let { UnfoldButton(it, ink, accent) }
    }
}

/** Le premier drapeau s'aligne sur le texte : sa cible, plus large que lui, déborde dans la marge. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun LanguageFlags(
    languages: List<String>,
    heardLanguage: String?,
    ink: Color,
    accent: Color,
    onSelect: (String) -> Unit,
    modifier: Modifier,
) {
    val heard = remember(heardLanguage) { heardLanguage?.let(LanguageCodeNormalizer::normalizeForDedup) }
    FlowRow(
        modifier = modifier.offset(x = -(MeeshyMinTapTarget - FlagWidth) / 2).selectableGroup(),
        verticalArrangement = Arrangement.spacedBy(MeeshyMinTapTarget - RowHeight),
    ) {
        languages.forEach { code ->
            val language = LanguageCodeNormalizer.normalizeForDedup(code)
            LanguageFlag(language, isHeard = language == heard, ink = ink, accent = accent, onSelect = { onSelect(code) })
        }
    }
}

@Composable
private fun LanguageFlag(language: String, isHeard: Boolean, ink: Color, accent: Color, onSelect: () -> Unit) {
    val locale = LocalConfiguration.current.locales[0]
    val label = rememberTranslationMarkWords().listen(MeeshyTranslationSheetMetrics.spokenLanguage(language, locale))
    val face = ComposerLanguage.flag(language)
    Column(
        modifier = Modifier
            .widthIn(min = MeeshyMinTapTarget)
            .heightIn(min = RowHeight)
            .selectable(
                selected = isHeard,
                interactionSource = remember { MutableInteractionSource() },
                indication = null,
                role = Role.Button,
                onClick = { if (!isHeard) onSelect() },
            )
            .semantics { contentDescription = label },
        verticalArrangement = Arrangement.spacedBy(MeeshySpacing.xxs, Alignment.CenterVertically),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Text(
            text = face,
            color = ink,
            fontSize = if (isWrittenFace(face)) WrittenFaceSize else FlagFaceSize,
            fontWeight = FontWeight.SemiBold,
            maxLines = 1,
            modifier = Modifier.decorative(),
        )
        Box(Modifier.size(width = FlagWidth, height = MeeshySpacing.xxs).background(if (isHeard) accent else Color.Transparent, CircleShape))
    }
}

@Composable
private fun UnfoldButton(unfolding: TranscriptUnfolding, ink: Color, accent: Color) {
    val label = stringResource(if (unfolding.isUnfolded) R.string.audio_transcription_collapse_a11y else R.string.audio_transcription_expand_a11y)
    Box(
        modifier = Modifier
            .heightIn(min = RowHeight)
            .clickable(
                interactionSource = remember { MutableInteractionSource() },
                indication = null,
                role = Role.Button,
                onClick = unfolding.toggle,
            )
            .semantics { contentDescription = label },
        contentAlignment = Alignment.Center,
    ) {
        Box(
            modifier = Modifier.size(width = UnfoldWidth, height = UnfoldHeight).background(accent.copy(alpha = UNFOLD_FILL_ALPHA), CircleShape),
            contentAlignment = Alignment.Center,
        ) {
            Icon(
                imageVector = if (unfolding.isUnfolded) MeeshyIcons.ChevronUp else MeeshyIcons.ChevronDown,
                contentDescription = null,
                tint = ink,
                modifier = Modifier.size(MeeshyIconSize.md),
            )
        }
    }
}

/** Une langue sans drapeau connu se montre par son code court. */
internal fun isWrittenFace(face: String): Boolean = face.all { it.code < 128 }

private val RowHeight = 32.dp
private val FlagWidth = 20.dp
private val FlagFaceSize = 18.sp
private val WrittenFaceSize = 13.sp
private val UnfoldWidth = 48.dp
private val UnfoldHeight = 28.dp
private const val UNFOLD_FILL_ALPHA = 0.18f
