package me.meeshy.app.calls

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import me.meeshy.sdk.model.call.CallPlaque
import me.meeshy.ui.theme.MeeshySpacing

/**
 * #25690 — l'annonce d'AVANT la connexion : sans pilule (sonnerie sortante, connexion), la plaque de la file
 * ([CallToastBus.plaques]) ne se dessinait nulle part, et une annonce née là (caméra refusée, appel parti en audio)
 * était effacée à la fin de l'appel sans avoir été vue. Elle se montre ici, au pied de l'écran, avec la même ligne
 * ([CallPlaqueRow]) et les mêmes délais ; dès la disposition connectée, la pilule prend le relais.
 */
@Composable
internal fun CallEarlyAnnouncement(
    plaque: CallPlaque?,
    toasts: CallToastBus,
    modifier: Modifier = Modifier,
) {
    plaque ?: return
    Box(
        modifier = modifier
            .fillMaxWidth()
            .padding(horizontal = MeeshySpacing.lg, vertical = MeeshySpacing.lg)
            .background(Color.Black.copy(alpha = 0.55f), RoundedCornerShape(MeeshySpacing.lg)),
    ) {
        CallPlaqueRow(
            plaque = plaque,
            tappable = toasts.isTappable(plaque.id),
            onAnswer = { accepted -> toasts.answer(plaque.id, accepted) },
            onDismiss = { toasts.dismiss(plaque.id) },
            onTap = { toasts.activate(plaque.id) },
        )
    }
}

/** Les phases SANS pilule où l'annonce se montre ici : la sonnerie sortante et la connexion — ni l'entrante, ni la fin, ni la connectée. */
internal fun showsEarlyAnnouncement(status: CallStatus, showsConnectedLayout: Boolean, isEnded: Boolean): Boolean =
    !showsConnectedLayout && !isEnded && status != CallStatus.INCOMING && status != CallStatus.IDLE
