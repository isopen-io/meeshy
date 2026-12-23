package me.meeshy.app.calls

import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import me.meeshy.sdk.model.call.CallPlaque
import me.meeshy.sdk.model.call.CallPlaqueQueue
import me.meeshy.ui.theme.MeeshySpacing

/**
 * #25690 — l'annonce d'AVANT la connexion : sans pilule (sonnerie sortante, connexion), la plaque de la file
 * ([CallToastBus.plaques]) ne se dessinait nulle part, et une annonce née là (caméra refusée, appel parti en audio)
 * était effacée à la fin de l'appel sans avoir été vue. Elle se montre ici, avec la même ligne ([CallPlaqueRow]), les
 * mêmes délais et le verre de la pilule ([CallControlsGlass]) ; dès la disposition connectée, la pilule prend le relais.
 *
 * Sa place est EN HAUT, comme iOS (`FeedbackToastOverlay`, `.overlay(alignment: .top)`) : au pied de l'écran, elle
 * couvrirait Raccrocher. Elle se pose sous l'en-tête ([EARLY_ANNOUNCEMENT_TOP]) pour ne masquer ni Réduire ni l'image
 * dans l'image. L'hôte lit la file lui-même : composé seulement avant la connexion, il ne recompose pas l'écran d'appel.
 */
@Composable
internal fun CallEarlyAnnouncement(
    toasts: CallToastBus,
    modifier: Modifier = Modifier,
    /** #24230 : au-dessus d'un mode (Effets, Montage), sans pilule, seules les questions se montrent. */
    onlyQuestions: Boolean = false,
) {
    val plaques by toasts.plaques.collectAsStateWithLifecycle()
    val plaque = earlyAnnouncementPlaque(plaques, onlyQuestions) ?: return
    CallControlsGlass(
        modifier = modifier
            .padding(top = EARLY_ANNOUNCEMENT_TOP, start = MeeshySpacing.lg, end = MeeshySpacing.lg)
            .fillMaxWidth(),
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

/**
 * #24230 — ce que l'hôte montre : la plaque de tête, ou au-dessus d'un mode la première QUESTION de la file, même derrière
 * une annonce (celle-ci, jamais dessinée sous un mode, ne partirait jamais).
 */
internal fun earlyAnnouncementPlaque(plaques: CallPlaqueQueue, onlyQuestions: Boolean): CallPlaque? =
    if (onlyQuestions) plaques.question else plaques.current

/** #24230 — une question qui attend, montrée ou derrière une annonce, garde la pilule à l'écran ; ni en PiP, ni sous un mode. */
internal fun questionHoldsThePill(plaques: CallPlaqueQueue, inPip: Boolean, freesTheScreen: Boolean): Boolean =
    plaques.question != null && !inPip && !freesTheScreen

/** Les phases SANS pilule où l'annonce se montre ici : la sonnerie sortante et la connexion — ni l'entrante, ni la fin, ni la connectée. */
internal fun showsEarlyAnnouncement(status: CallStatus, showsConnectedLayout: Boolean, isEnded: Boolean): Boolean =
    !showsConnectedLayout && !isEnded && status != CallStatus.INCOMING && status != CallStatus.IDLE

/** Sous l'en-tête de l'appel ([CallHeaderBar] : une marge de 4 dp et des puces de 48 dp), avec un pas d'écart. */
private val EARLY_ANNOUNCEMENT_TOP: Dp = MeeshySpacing.xs + 48.dp + MeeshySpacing.sm
