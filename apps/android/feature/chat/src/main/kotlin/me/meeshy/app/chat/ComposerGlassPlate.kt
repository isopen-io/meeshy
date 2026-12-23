package me.meeshy.app.chat

import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.snap
import androidx.compose.animation.core.tween
import androidx.compose.animation.expandVertically
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.shrinkVertically
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import me.meeshy.sdk.model.composer.ComposerPlateStyle
import me.meeshy.sdk.model.accessibility.MotionSpecs
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.component.chrome.LocalGlassScene
import me.meeshy.ui.component.chrome.MeeshyGlassSurface
import me.meeshy.ui.component.kit.ProvideMeeshyGlassNesting
import me.meeshy.ui.motion.MeeshyAnimatedVisibility
import me.meeshy.ui.theme.MeeshySpacing

/**
 * La plaque de verre UNIQUE de la barre de composition : bandeaux, plateau, rails et panneaux y vivent ensemble
 * (iOS `ComposerPlate`). [shown] vient de [ComposerPlateLaw] : sans bande ni panneau, la barre est transparente, au repos
 * comme au focus (#25712) ; la plaque paraît et s'efface en fondu. [carriesPanel] : elle porte le panneau, qui disparaît d'un
 * coup ; elle part avec lui, à la même image (#26168). Le fil se devine au travers ([LocalGlassScene]). Le flou (API 31+) ou le repli opaque est celui de
 * [MeeshyGlassSurface] ; la forme suit [ComposerPlateStyle]. La plaque est DERRIÈRE le contenu, jamais son hôte : le
 * champ et les boutons ronds de la ligne gardent leur propre verre, qu'elle soit là ou non ([ComposerVoiceLine]).
 */
@Composable
internal fun ComposerGlassPlate(
    modifier: Modifier = Modifier,
    foldSlot: (@Composable () -> Unit)? = null,
    protectionTint: Color? = null,
    shown: Boolean = true,
    carriesPanel: Boolean = false,
    content: @Composable () -> Unit,
) {
    val shape = RoundedCornerShape(ComposerPlateStyle.CORNER_RADIUS_DP.dp)
    val still = LocalReduceMotion.current
    val last = remember { PlateLoad() }
    if (shown) last.panel = carriesPanel
    val gone = !shown && last.panel
    val presence by animateFloatAsState(
        targetValue = if (shown) 1f else 0f,
        animationSpec = when {
            gone -> snap()
            still -> tween(MotionSpecs.REDUCED_FADE_MILLIS)
            else -> composerRise()
        },
        label = "composerPlate",
    )
    val drawn by remember { derivedStateOf { presence > 0f } }
    Box(
        modifier = modifier
            .fillMaxWidth()
            .padding(start = MeeshySpacing.sm, end = MeeshySpacing.sm, bottom = MeeshySpacing.xs),
    ) {
        if (drawn && !gone) {
            MeeshyGlassSurface(
                modifier = Modifier
                    .matchParentSize()
                    .graphicsLayer { alpha = presence.coerceIn(0f, 1f) }
                    .testTag(COMPOSER_PLATE_TAG),
                shape = shape,
                tint = protectionTint,
                liquid = true,
                scene = LocalGlassScene.current,
            ) {}
        }
        ProvideMeeshyGlassNesting(nested = true) { Column(Modifier.fillMaxWidth()) { content() } }
        if (foldSlot != null) ComposerFoldSlot(Modifier.align(Alignment.TopEnd), foldSlot)
    }
}

/** Ce que la plaque portait la dernière fois qu'elle était là. */
private class PlateLoad {
    var panel = false
}

internal const val COMPOSER_PLATE_TAG = "composer-plate"

/**
 * Un bandeau posé au-dessus de la ligne (réponse, modification, pièces en attente, collage) : il paraît et s'en va
 * doucement, du même mouvement que la plaque. Pendant la sortie, le dernier [value] se dessine encore.
 */
@Composable
internal fun <T : Any> ComposerContextBand(value: T?, content: @Composable (T) -> Unit) {
    MeeshyAnimatedVisibility(
        value = value,
        enter = fadeIn(composerRise()) + expandVertically(composerRise(), expandFrom = Alignment.Top),
        exit = fadeOut(composerRise()) + shrinkVertically(composerRise(), shrinkTowards = Alignment.Top),
        label = "composerContextBand",
    ) { shown -> content(shown) }
}

/** L'emplacement du chevron de repli fourni par l'hôte, posé dans l'angle haut droit de la plaque. */
@Composable
internal fun ComposerFoldSlot(modifier: Modifier = Modifier, content: @Composable () -> Unit) {
    Box(modifier.padding(MeeshySpacing.xs)) { content() }
}
