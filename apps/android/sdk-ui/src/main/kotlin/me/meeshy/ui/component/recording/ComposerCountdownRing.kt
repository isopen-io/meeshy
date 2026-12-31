package me.meeshy.ui.component.recording

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import me.meeshy.sdk.model.composer.ComposerVoiceBandLaw
import me.meeshy.sdk.model.media.CaptureLimitLaw
import me.meeshy.ui.component.kit.MeeshyProgressRing
import me.meeshy.ui.component.kit.MeeshyProgressRingTint
import me.meeshy.ui.theme.MeeshyControlSize
import me.meeshy.ui.theme.MeeshyTheme

/** Le repère de test de l'anneau du temps qui reste. */
internal const val COMPOSER_COUNTDOWN_RING_TAG: String = "composer-countdown-ring"

/**
 * **Le temps qui reste d'une prise vocale se lit en rond** (iOS `ComposerCountdownRing`, #26781) : sous un plafond,
 * l'anneau du kit entoure [content] — le ■ mains libres, ou, plus grand, le point rouge qui clignote quand le doigt tient
 * le micro. Il passe à l'orange sur les dix dernières secondes, se tait (le minuteur dit déjà le temps) et ne prend aucun
 * toucher. Il saute à sa valeur : dix pas par seconde d'un demi-pixel se voient continus, et une animation relancée à
 * chaque pas tiendrait l'écran éveillé toute la prise. Sans plafond, la marque reste seule.
 */
@Composable
internal fun ComposerCountdownRing(
    mark: ComposerVoiceBandLaw.Mark,
    elapsedSeconds: Double,
    limitSeconds: Double?,
    content: @Composable () -> Unit,
) {
    val progress = CaptureLimitLaw.fraction(elapsedSeconds, limitSeconds)
    if (limitSeconds == null || progress == null) {
        content()
    } else {
        val tokens = MeeshyTheme.tokens
        val closing = CaptureLimitLaw.remainingSeconds(elapsedSeconds, limitSeconds) != null
        Box(
            modifier = Modifier.size(MeeshyControlSize.tapTarget).testTag(COMPOSER_COUNTDOWN_RING_TAG),
            contentAlignment = Alignment.Center,
        ) {
            content()
            MeeshyProgressRing(
                progress = progress,
                label = null,
                diameter = ComposerVoiceBandLaw.ringDiameterDp(mark).dp,
                tint = MeeshyProgressRingTint.Solid(if (closing) tokens.warning else tokens.textPrimary),
                showsPercent = false,
                animatesProgress = false,
            )
        }
    }
}
