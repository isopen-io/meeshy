package me.meeshy.app.kernel

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import me.meeshy.feature.kernel.R
import me.meeshy.ui.component.chrome.MeeshyGlassSurface
import me.meeshy.ui.haptics.rememberMeeshyHaptics
import me.meeshy.ui.motion.meeshyReducedFadeIn
import me.meeshy.ui.motion.meeshyReducedFadeOut
import me.meeshy.ui.theme.MeeshyRadius
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.theme.MeeshyTheme

/**
 * « Préparation… » tant qu'une garde lit ses médias (relecture de #24445, miroir de `MediaSavePreparingIndicator`, iOS) :
 * un verre au centre, par-dessus l'écran du moment, qui ne prend pas le toucher ; un léger retour haptique quand la garde
 * part, et TalkBack l'annonce. Sans lui, l'appui ne montrait rien jusqu'à la feuille — jusqu'à deux délais de 30 s.
 */
@Composable
fun KernelKeepPreparingIndicator(preparing: Boolean) {
    val haptics = rememberMeeshyHaptics()
    LaunchedEffect(preparing) { if (preparing) haptics.light() }
    val label = stringResource(R.string.kernel_keep_preparing)
    Box(modifier = Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
        AnimatedVisibility(visible = preparing, enter = meeshyReducedFadeIn(), exit = meeshyReducedFadeOut()) {
            MeeshyGlassSurface(shape = RoundedCornerShape(MeeshyRadius.lg)) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.md),
                    modifier = Modifier
                        .padding(horizontal = MeeshySpacing.xl, vertical = MeeshySpacing.md)
                        .semantics(mergeDescendants = true) {
                            liveRegion = LiveRegionMode.Polite
                            contentDescription = label
                        },
                ) {
                    CircularProgressIndicator(
                        color = MeeshyTheme.tokens.textPrimary,
                        strokeWidth = 2.dp,
                        modifier = Modifier.size(INDICATOR_SIZE),
                    )
                    Text(
                        text = label,
                        style = MaterialTheme.typography.bodyMedium.copy(fontWeight = FontWeight.Medium),
                        color = MeeshyTheme.tokens.textPrimary,
                    )
                }
            }
        }
    }
}

private val INDICATOR_SIZE = 20.dp
