package me.meeshy.ui.component.audio.editor

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import me.meeshy.sdk.model.audioedit.AudioEditError
import me.meeshy.sdk.model.audioedit.AudioEditorMode
import me.meeshy.sdk.model.audioedit.AudioEditorTool
import me.meeshy.ui.R
import me.meeshy.ui.accessibility.meeshyTapTarget
import me.meeshy.ui.component.kit.MeeshyButton
import me.meeshy.ui.component.kit.MeeshyButtonKind
import me.meeshy.ui.component.kit.MeeshyButtonWidth
import me.meeshy.ui.component.kit.MeeshyGlassButton
import me.meeshy.ui.component.kit.MeeshyGlassButtonActivation
import me.meeshy.ui.component.kit.MeeshyGlassButtonSize
import me.meeshy.ui.component.kit.MeeshyGlassTone
import me.meeshy.ui.component.kit.MeeshySegmented
import me.meeshy.ui.component.kit.MeeshySegmentedOption
import me.meeshy.ui.component.kit.MeeshySegmentedTone
import me.meeshy.ui.haptics.rememberMeeshyHaptics
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.LocalMeeshyTokens
import me.meeshy.ui.theme.MeeshyRadius
import me.meeshy.ui.theme.MeeshySpacing

/** Un bouton rond du bandeau (fermer, annuler, rétablir) : verre du kit, à l'encre du thème, cible étendue à 48 dp. */
@Composable
internal fun CircleButton(
    icon: ImageVector,
    description: String,
    enabled: Boolean = true,
    size: MeeshyGlassButtonSize = MeeshyGlassButtonSize.S36,
    onClick: () -> Unit,
) {
    MeeshyGlassButton(
        icon = icon,
        label = description,
        onClick = onClick,
        size = size,
        tone = MeeshyGlassTone.Theme,
        enabled = enabled,
    )
}

/** L'interrupteur Simple / Pro. */
@Composable
internal fun ModeSwitcher(mode: AudioEditorMode, onMode: (AudioEditorMode) -> Unit) {
    MeeshySegmented(
        label = stringResource(R.string.audio_editor_mode_label),
        selected = mode,
        onSelect = onMode,
        options = listOf(
            MeeshySegmentedOption(AudioEditorMode.SIMPLE, stringResource(R.string.audio_editor_mode_simple)),
            MeeshySegmentedOption(AudioEditorMode.PRO, stringResource(R.string.audio_editor_mode_pro)),
        ),
        tone = MeeshySegmentedTone.Theme,
    )
}

/** La bande d'outils : un bouton de verre par outil, le sélectionné allumé à l'accent, sa légende dessous. */
@Composable
internal fun AudioEditorToolStrip(
    tools: List<AudioEditorTool>,
    active: AudioEditorTool?,
    accent: Color,
    onSelect: (AudioEditorTool?) -> Unit,
) {
    val tokens = LocalMeeshyTokens.current
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceEvenly) {
        tools.forEach { tool ->
            val selected = tool == active
            Column(
                Modifier.padding(MeeshySpacing.xs),
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.spacedBy(MeeshySpacing.xs),
            ) {
                MeeshyGlassButton(
                    icon = toolIcon(tool),
                    label = toolLabel(tool),
                    onClick = { onSelect(if (selected) null else tool) },
                    size = MeeshyGlassButtonSize.S48,
                    activation = MeeshyGlassButtonActivation.Selected(selected),
                    tone = MeeshyGlassTone.Theme,
                    tint = accent,
                )
                Text(
                    toolLabel(tool),
                    Modifier.clearAndSetSemantics { },
                    color = if (selected) tokens.textPrimary else tokens.textMuted,
                    fontSize = 11.sp,
                    fontWeight = FontWeight.Medium,
                    maxLines = 1,
                )
            }
        }
    }
}

/** Le bouton du bas : « Appliquer » tant qu'un réglage est armé, « Utiliser l'audio » sinon. */
@Composable
internal fun AudioEditorBottomButton(canApply: Boolean, enabled: Boolean, accent: Color, onClick: () -> Unit) {
    val haptics = rememberMeeshyHaptics()
    MeeshyButton(
        title = stringResource(if (canApply) R.string.audio_editor_apply else R.string.audio_editor_use),
        onClick = {
            if (canApply) haptics.medium() else haptics.success()
            onClick()
        },
        kind = MeeshyButtonKind.Primary,
        width = MeeshyButtonWidth.Fill,
        tint = accent,
        enabled = enabled,
    )
}

/** L'échec d'une édition, dit sans jargon ; la croix le ferme. */
@Composable
internal fun AudioEditorErrorBanner(error: AudioEditError, onDismiss: () -> Unit) {
    val tokens = LocalMeeshyTokens.current
    val unreadable = error == AudioEditError.SourceUnreadable || error == AudioEditError.NoAudioTrack
    Row(
        Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(MeeshyRadius.smPlus))
            .background(tokens.error.copy(alpha = 0.1f))
            .padding(horizontal = MeeshySpacing.md, vertical = MeeshySpacing.sm),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.sm),
    ) {
        Icon(MeeshyIcons.Warning, null, Modifier.size(16.dp), tint = tokens.error)
        Text(
            stringResource(if (unreadable) R.string.audio_editor_error_load else R.string.audio_editor_error_generic),
            Modifier.weight(1f),
            color = tokens.textSecondary,
            fontSize = 13.sp,
        )
        Icon(
            MeeshyIcons.Close,
            stringResource(R.string.audio_editor_error_dismiss),
            Modifier.clickable(role = Role.Button, onClick = onDismiss).meeshyTapTarget().size(16.dp),
            tint = tokens.textMuted,
        )
    }
}

/** Le voile « Traitement… » : il avale les touchers pendant que la nouvelle version se cuit. */
@Composable
internal fun AudioEditorProcessingOverlay(modifier: Modifier = Modifier) {
    Box(
        modifier
            .background(Color.Black.copy(alpha = 0.35f))
            .pointerInput(Unit) { awaitPointerEventScope { while (true) awaitPointerEvent().changes.forEach { it.consume() } } },
        contentAlignment = Alignment.Center,
    ) {
        Column(
            Modifier
                .clip(RoundedCornerShape(MeeshyRadius.lgPlus))
                .background(Color.Black.copy(alpha = 0.55f))
                .padding(MeeshySpacing.xxl),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(MeeshySpacing.md),
        ) {
            CircularProgressIndicator(color = Color.White)
            Text(stringResource(R.string.audio_editor_processing), color = Color.White, fontSize = 13.sp, textAlign = TextAlign.Center)
        }
    }
}
