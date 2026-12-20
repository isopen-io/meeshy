package me.meeshy.ui.component.recording

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.scale
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import me.meeshy.sdk.model.composer.ComposerHoldCapsuleLaw
import me.meeshy.sdk.model.composer.ComposerVoiceBandLaw
import me.meeshy.sdk.model.composer.RecordingGestureTrack
import me.meeshy.sdk.model.waveform.VoiceRecordingSession
import me.meeshy.ui.R
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.component.message.meeshyComposerGlass
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshyMotion
import me.meeshy.ui.theme.MeeshyMotionRecipe
import me.meeshy.ui.theme.MeeshyMotionToken
import me.meeshy.ui.theme.MeeshyRadius
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.theme.MeeshyTheme

/** Le repère de test de la capsule du maintien. */
public const val COMPOSER_HOLD_CAPSULE_TAG: String = "composer-hold-capsule"

/** Une plaque haute de la bande et de la rangée : un rayon de panneau, jamais une capsule ovale (iOS `plate`, #24717). */
private val PlateShape = RoundedCornerShape(MeeshyRadius.xxl)

/**
 * **Le doigt tient le micro : la bande d'onde et la rangée deviennent UNE plaque de verre** (iOS `ComposerHoldCapsule`,
 * #24624, #24717 ; Android #24433). En haut, le spectre d'un seul tenant, peint du grave à l'aigu comme le talkie, et
 * « ● 0:04 » posé PAR-DESSUS en son centre ; en bas, « ↑ 🔒 » au début, qui se montre à mesure que le doigt monte, et
 * « Glisser pour annuler » à la fin (à droite en LTR, à gauche en RTL : le bord où le geste annule), qui s'allume à
 * mesure qu'il approche du bord puis passe à la corbeille rouge au seuil armé. [hold] est lu dans le sens de la lecture ;
 * le reflet et le point de naissance se rendent à l'écran ([ComposerHoldCapsuleLaw.onScreen]). Un reflet scintille sous le doigt (fixe sous « Réduire les animations ») et la plaque rougit vers le bord
 * d'annulation. Elle est posée PAR-DESSUS la bande et la rangée, qui restent dans l'arbre : le champ garde son focus.
 *
 * Elle naît en s'étirant depuis le point où le doigt s'est posé jusqu'aux deux bords (ressort `morph`) ; sous « Réduire
 * les animations », elle paraît d'un coup et l'hôte la fond.
 */
@Composable
public fun ComposerHoldCapsule(
    hold: RecordingGestureTrack,
    session: VoiceRecordingSession,
    accentColor: Color,
    modifier: Modifier = Modifier,
    limitSeconds: Double? = null,
) {
    val tokens = MeeshyTheme.tokens
    val reduceMotion = LocalReduceMotion.current
    val progress = hold.cancelProgress
    val rtl = LocalLayoutDirection.current == LayoutDirection.Rtl
    val anchor = remember { ComposerHoldCapsuleLaw.onScreen(ComposerHoldCapsuleLaw.anchor(hold), rtl) }
    val stretch = remember { Animatable(if (reduceMotion) 1f else STRETCH_FROM) }
    LaunchedEffect(Unit) {
        val morph = MeeshyMotionRecipe.resolve(MeeshyMotionToken.Morph, reduce = false)
        stretch.animateTo(1f, MeeshyMotion.springFor(requireNotNull(morph.response), requireNotNull(morph.damping)))
    }
    Box(
        modifier = modifier
            .fillMaxSize()
            .graphicsLayer {
                scaleX = stretch.value
                transformOrigin = TransformOrigin(anchor, 0.5f)
            }
            .clip(PlateShape)
            .meeshyComposerGlass(PlateShape, tint = accentColor.copy(alpha = 0.18f))
            .testTag(COMPOSER_HOLD_CAPSULE_TAG),
    ) {
        HoldGlow(
            centre = ComposerHoldCapsuleLaw.onScreen(
                ComposerHoldCapsuleLaw.glowCentre(fingerX = hold.fingerX, start = hold.rowStart, end = hold.rowEnd),
                rtl,
            ),
            progress = progress,
            accentColor = accentColor,
            errorColor = tokens.error,
        )
        Column(Modifier.fillMaxSize()) {
            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .height(ComposerVoiceBandLaw.HEIGHT_DP.dp)
                    .padding(horizontal = MeeshySpacing.md),
                contentAlignment = Alignment.Center,
            ) {
                ComposerVoiceSpectrum(levels = session.levels, modifier = Modifier.fillMaxSize())
                ComposerVoiceCounter(session = session, limitSeconds = limitSeconds) {
                    ComposerRecordingDot(alpha = session.recordingDotOpacity(reduceMotion = LocalReduceMotion.current))
                }
            }
            Row(
                modifier = Modifier.fillMaxWidth().weight(1f).padding(start = MeeshySpacing.md, end = MeeshySpacing.sm),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.sm),
            ) {
                LockHint(progress = hold.lockProgress, accentColor = accentColor, mutedColor = tokens.textMuted)
                Spacer(Modifier.weight(1f))
                CancelHint(progress = progress, armedColor = tokens.error, mutedColor = tokens.textMuted)
            }
        }
    }
}

@Composable
private fun LockHint(progress: Float, accentColor: Color, mutedColor: Color) {
    val label = stringResource(R.string.composer_recording_slide_up_to_keep)
    val color = if (progress > 0f) accentColor else mutedColor
    Row(
        modifier = Modifier
            .offset(y = (-6 * progress).dp)
            .alpha(0.6f + 0.4f * progress)
            .clearAndSetSemantics { contentDescription = label },
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(MeeshyIcons.ChevronUp, contentDescription = null, tint = color, modifier = Modifier.size(16.dp))
        Icon(MeeshyIcons.Lock, contentDescription = null, tint = color, modifier = Modifier.size(14.dp))
    }
}

/** Seule l'icône grandit : l'indice garde sa place sous le spectre. */
@Composable
private fun CancelHint(progress: Float, armedColor: Color, mutedColor: Color) {
    val label = stringResource(R.string.composer_recording_slide_to_cancel)
    val armed = ComposerHoldCapsuleLaw.armed(progress)
    val color = if (armed) armedColor else mutedColor
    Row(
        modifier = Modifier
            .alpha(0.6f + 0.4f * progress)
            .padding(start = MeeshySpacing.xs)
            .clearAndSetSemantics { contentDescription = label },
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.xxs),
    ) {
        Text(
            text = label,
            color = color,
            style = MaterialTheme.typography.labelMedium,
            fontWeight = FontWeight.SemiBold,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
            modifier = Modifier.weight(1f, fill = false),
        )
        Icon(
            imageVector = if (armed) MeeshyIcons.DeleteFilled else MeeshyIcons.Close,
            contentDescription = null,
            tint = color,
            modifier = Modifier.size(20.dp).scale(ComposerHoldCapsuleLaw.hintScale(progress)),
        )
    }
}

/** Le reflet sous le doigt, qui scintille doucement ; la plaque rougit vers le bord d'annulation. */
@Composable
private fun HoldGlow(centre: Float, progress: Float, accentColor: Color, errorColor: Color) {
    val reduceMotion = LocalReduceMotion.current
    val twinkle = if (reduceMotion) {
        TWINKLE_LOW
    } else {
        val transition = rememberInfiniteTransition(label = "composer-hold-twinkle")
        val value by transition.animateFloat(
            initialValue = TWINKLE_LOW,
            targetValue = 1f,
            animationSpec = infiniteRepeatable(tween(TWINKLE_MILLIS), RepeatMode.Reverse),
            label = "composer-hold-twinkle-alpha",
        )
        value
    }
    Canvas(Modifier.fillMaxSize()) {
        drawRect(errorColor.copy(alpha = 0.28f * progress))
        val at = Offset(size.width * centre, size.height / 2f)
        drawCircle(
            brush = Brush.radialGradient(listOf(accentColor.copy(alpha = 0.55f * twinkle), Color.Transparent), at, 72.dp.toPx()),
            radius = 72.dp.toPx(),
            center = at,
        )
        drawCircle(
            brush = Brush.radialGradient(listOf(Color.White.copy(alpha = 0.35f), Color.Transparent), at, 22.dp.toPx()),
            radius = 22.dp.toPx(),
            center = at,
        )
    }
}

private const val STRETCH_FROM: Float = 0.2f
private const val TWINKLE_LOW: Float = 0.6f
private const val TWINKLE_MILLIS: Int = 900
