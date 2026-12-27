package me.meeshy.app.calls

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.EnterTransition
import androidx.compose.animation.ExitTransition
import androidx.compose.animation.core.tween
import androidx.compose.animation.expandHorizontally
import androidx.compose.animation.expandVertically
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.scaleIn
import androidx.compose.animation.scaleOut
import androidx.compose.animation.shrinkHorizontally
import androidx.compose.animation.shrinkVertically
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.VolumeUp
import androidx.compose.material.icons.filled.CloudOff
import androidx.compose.material.icons.filled.MicOff
import androidx.compose.material.icons.filled.Sync
import androidx.compose.material.icons.outlined.MicOff
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import me.meeshy.feature.calls.R
import me.meeshy.sdk.model.call.CallAudioStageLayout
import me.meeshy.sdk.model.call.CallChromeStow
import me.meeshy.sdk.model.call.CallStateIcon
import me.meeshy.sdk.model.call.CallStateIcons
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.theme.MeeshyTheme

private val PAIR_AVATAR_SIZE = CallAudioStageLayout.FULL_AVATAR_DP.dp
private const val PILL_BACKGROUND_ALPHA = 0.15f
private const val LOCAL_BADGE_RATIO = 0.4f
internal val LOCAL_BADGE_MIN = 44.dp
internal val TIGHT_BADGE_MIN = 20.dp

/**
 * La disposition AUDIO de l'appel établi (miroir de iOS `audioCallLayout`) : la paire d'avatars de
 * 120 dp (le correspondant et, en pastille, soi), son nom, la durée, puis la rangée des états — reconnexion, micro
 * coupé, contact en sourdine, haut-parleur, serveur déconnecté —, chacun dit par son ICÔNE seule (#24129), sa phrase
 * restant à TalkBack. Une icône n'existe que tant que sa cause dure.
 *
 * [signalingDegraded] vient de la couture de signalisation (`false` tant que rien ne l'alimente).
 */
@Composable
internal fun CallAudioStage(
    state: CallUiState,
    peer: CallPeerVisual,
    modifier: Modifier = Modifier,
    signalingDegraded: Boolean = false,
    networkLost: Boolean = false,
    /** D'où vient « le pair parle » : l'anneau et le halo de sa couleur n'existent qu'à la parole (P9). */
    peerSpeech: CallPeerSpeechSource = CallPeerSpeechSource.NONE,
) {
    Column(
        modifier = modifier,
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(MeeshySpacing.lg),
    ) {
        CallAvatarPair(
            name = state.peerName,
            peer = peer,
            size = PAIR_AVATAR_SIZE,
            peerSpeech = peerSpeech,
        )
        Text(
            text = callPeerTitle(state.peerName),
            style = MaterialTheme.typography.headlineMedium,
            fontWeight = FontWeight.SemiBold,
            color = CallPalette.Ink,
        )
        state.durationLabel?.let { clock -> CallStageDuration(clock, state.durationSeconds, live = state.hasLiveClock) }
        CallStagePills(state, signalingDegraded, networkLost = networkLost)
    }
}

/** Le correspondant et, en pastille au coin bas-fin, soi : décoratif, le nom est lu par le texte voisin. */
@Composable
internal fun CallAvatarPair(
    name: String,
    peer: CallPeerVisual,
    size: Dp,
    modifier: Modifier = Modifier,
    /** Sa couleur d'auteur ([CallTileRim.peerFace]) et sa parole : l'anneau et le halo fondent à l'opacité ; au repos, rien. */
    peerSpeech: CallPeerSpeechSource = CallPeerSpeechSource.NONE,
    /** #18488 : the floor of the « you » badge; the tight avatar of a low window lowers it so the badge never outgrows its avatar. */
    badgeMin: Dp = LOCAL_BADGE_MIN,
) {
    val badge = maxOf(badgeMin, size * LOCAL_BADGE_RATIO)
    val reach = callSpeakingReach(compact = false)
    Box(modifier = modifier.clearAndSetSemantics { }) {
        CallSpeakingAvatar(
            name = name,
            size = size,
            avatarUrl = peer.avatarUrl,
            colorHex = CallTileRim.peerFace(peerSpeech.peerUserId),
            speaking = rememberPeerSpeaking(peerSpeech),
            reduceMotion = rememberCallReduceMotion(),
            compact = false,
            ring = peer.ring,
        )
        CallAvatarDisc(
            name = peer.localBadgeName(stringResource(R.string.call_avatar_you)),
            size = badge,
            avatarUrl = peer.selfAvatarUrl,
            modifier = Modifier.align(Alignment.BottomEnd).offset(x = badge * 0.22f - reach, y = badge * 0.12f - reach),
        )
    }
}

/**
 * La durée de l'appel, lue « Durée de l'appel » puis son temps parlé. [compact] : la ligne de l'en-tête compact
 * (#17529, iOS `CallCompactAudioHeader`), sans capsule, en chiffres tabulaires.
 */
@Composable
internal fun CallStageDuration(fixedClock: String, fixedSeconds: Long, live: Boolean, compact: Boolean = false) {
    val seconds = liveOrFixedSeconds(live, LocalCallLiveSeconds.current, fixedSeconds)
    val clock = if (live) clockLabel(seconds) else fixedClock
    val resources = LocalContext.current.resources
    val description = stringResource(R.string.call_duration_a11y)
    val spoken = remember(seconds, resources) { CallSpokenDuration.spoken(resources, seconds) }
    val capsule = if (compact) {
        Modifier
    } else {
        Modifier
            .background(CallPalette.Brand.copy(alpha = PILL_BACKGROUND_ALPHA), CircleShape)
            .padding(horizontal = MeeshySpacing.lg, vertical = MeeshySpacing.xsPlus)
    }
    Text(
        text = clock,
        style = if (compact) MaterialTheme.typography.bodySmall.copy(fontFeatureSettings = "tnum") else MaterialTheme.typography.bodyLarge,
        fontWeight = FontWeight.Medium,
        color = CallPalette.Brand,
        modifier = capsule
            .semantics {
                contentDescription = description
                stateDescription = spoken
            },
    )
}

/**
 * #24129 — la rangée des états sous la durée : une icône par état ([CallStateIcons.stage]), aucune phrase écrite. Loi 17 :
 * aucune n'apparaît ni ne disparaît d'un coup ; chacune grandit sur place en faisant sa place ([CallStateRowMotion]).
 * L'écart entre deux icônes est porté par chacune, pour que celle qui part n'en laisse aucun derrière elle.
 */
@Composable
internal fun CallStagePills(
    state: CallUiState,
    signalingDegraded: Boolean,
    horizontalAlignment: Alignment.Horizontal = Alignment.CenterHorizontally,
    networkLost: Boolean = false,
) {
    val icons = CallStateIcons.stage(
        isNetworkLost = networkLost,
        isReconnecting = state.status == CallStatus.RECONNECTING,
        isMuted = state.isMuted,
        isPeerMuted = state.isPeerMuted,
        isSpeaker = state.isSpeakerOn,
        isSignalingDegraded = signalingDegraded,
        isPeerReconnecting = state.isPeerReconnecting,
    )
    val reduceMotion = rememberCallReduceMotion()
    val motion = remember(reduceMotion) { CallStateRowMotion.of(reduceMotion) }
    val flush = if (horizontalAlignment == Alignment.Start) Modifier.offset(x = -STATE_ICON_GAP / 2) else Modifier
    AnimatedVisibility(visible = icons.isNotEmpty(), enter = motion.rowEnter, exit = motion.rowExit) {
        Row(
            modifier = flush,
            horizontalArrangement = Arrangement.spacedBy(0.dp, horizontalAlignment),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            CallStateIcons.ROW.forEach { icon ->
                AnimatedVisibility(visible = icon in icons, enter = motion.iconEnter, exit = motion.iconExit) {
                    val tint = callStateIconTint(icon)
                    CallStateIconBadge(
                        icon, state.reconnectAttempt, tint, background = tint.copy(alpha = PILL_BACKGROUND_ALPHA),
                        modifier = Modifier.padding(horizontal = STATE_ICON_GAP / 2),
                        peerName = state.peerReconnectingName,
                    )
                }
            }
        }
    }
}

/**
 * Loi 17 pour la rangée des états : une icône grandit sur place et écarte ses voisines, la rangée entière s'ouvre sous la
 * durée ; « Réduire les animations » ne garde qu'un fondu court, sans déplacement.
 */
private class CallStateRowMotion(
    val iconEnter: EnterTransition,
    val iconExit: ExitTransition,
    val rowEnter: EnterTransition,
    val rowExit: ExitTransition,
) {
    companion object {
        fun of(reduceMotion: Boolean): CallStateRowMotion {
            val millis = CallChromeStow.fadeMillis(reduceMotion)
            val appear = fadeIn(animationSpec = tween(millis))
            val vanish = fadeOut(animationSpec = tween(millis))
            if (reduceMotion) return CallStateRowMotion(appear, vanish, appear, vanish)
            return CallStateRowMotion(
                iconEnter = appear + scaleIn(animationSpec = tween(millis)) +
                    expandHorizontally(animationSpec = tween(millis), expandFrom = Alignment.CenterHorizontally),
                iconExit = vanish + scaleOut(animationSpec = tween(millis)) +
                    shrinkHorizontally(animationSpec = tween(millis), shrinkTowards = Alignment.CenterHorizontally),
                rowEnter = appear + expandVertically(animationSpec = tween(millis), expandFrom = Alignment.Top),
                rowExit = vanish + shrinkVertically(animationSpec = tween(millis), shrinkTowards = Alignment.Top),
            )
        }
    }
}

/**
 * #24129 — un état de l'appel dit par son icône seule, sur un disque : TalkBack lit sa phrase entière ([callStateIconSpeech]).
 * La scène audio et la vignette de l'appel réduit (#24128) la posent toutes deux.
 */
@Composable
internal fun CallStateIconBadge(
    icon: CallStateIcon,
    reconnectAttempt: Int,
    tint: Color,
    background: Color,
    modifier: Modifier = Modifier,
    size: Dp = STATE_ICON_BADGE,
    peerName: String = "",
) {
    val speech = callStateIconSpeech(icon, reconnectAttempt, peerName)
    Box(
        modifier = modifier
            .size(size)
            .background(background, CircleShape)
            .clearAndSetSemantics { contentDescription = speech },
        contentAlignment = Alignment.Center,
    ) {
        Icon(callStateIconVector(icon), contentDescription = null, tint = tint, modifier = Modifier.size(size * STATE_ICON_RATIO))
    }
}

internal fun callStateIconVector(icon: CallStateIcon): ImageVector = when (icon) {
    CallStateIcon.NETWORK_LOST -> MeeshyIcons.WifiOff
    CallStateIcon.RECONNECTING -> Icons.Filled.Sync
    CallStateIcon.SIGNALING_DEGRADED -> Icons.Filled.CloudOff
    CallStateIcon.MUTED -> Icons.Filled.MicOff
    CallStateIcon.PEER_MUTED -> Icons.Outlined.MicOff
    CallStateIcon.SPEAKER -> Icons.AutoMirrored.Filled.VolumeUp
    CallStateIcon.PEER_RECONNECTING -> Icons.Filled.Sync
}

/** La phrase que l'icône remplace à l'écran, et que TalkBack lit toujours. */
@Composable
internal fun callStateIconSpeech(icon: CallStateIcon, reconnectAttempt: Int, peerName: String = ""): String = when (icon) {
    CallStateIcon.NETWORK_LOST -> stringResource(R.string.call_stage_network_lost)
    CallStateIcon.RECONNECTING -> stringResource(R.string.call_status_reconnecting, reconnectAttempt)
    CallStateIcon.SIGNALING_DEGRADED -> stringResource(R.string.call_stage_signaling)
    CallStateIcon.MUTED -> stringResource(R.string.call_stage_muted)
    CallStateIcon.PEER_MUTED -> stringResource(R.string.call_stage_peer_muted)
    CallStateIcon.SPEAKER -> stringResource(R.string.call_stage_speaker)
    CallStateIcon.PEER_RECONNECTING -> stringResource(R.string.call_stage_peer_reconnecting, peerName)
}

/**
 * La teinte d'un état (iOS `CallStateIcon.tone`) : l'ambre d'alerte pour le lien, l'erreur pour mon micro coupé,
 * l'encre secondaire pour celui de l'autre, l'information pour le haut-parleur.
 */
@Composable
internal fun callStateIconTint(icon: CallStateIcon): Color = when (icon) {
    CallStateIcon.NETWORK_LOST, CallStateIcon.RECONNECTING, CallStateIcon.SIGNALING_DEGRADED, CallStateIcon.PEER_RECONNECTING ->
        MeeshyTheme.tokens.warning
    CallStateIcon.MUTED -> MeeshyTheme.tokens.error
    CallStateIcon.PEER_MUTED -> CallPalette.InkSecondary
    CallStateIcon.SPEAKER -> MeeshyTheme.tokens.info
}

private val STATE_ICON_BADGE = 28.dp
private val STATE_ICON_GAP = MeeshySpacing.sm
private const val STATE_ICON_RATIO = 0.57f

/**
 * #17945 (B) et son extension, loi 11 — le fond de la scène : derrière l'avatar d'un duo audio (l'avatar regrandit à
 * 120 dp, [CallAudioStageLayout]) et autour de la grille d'un groupe, caméras allumées ou non. Un toucher y range
 * l'en-tête, la pilule et le journal, un nouveau toucher les rend. Posé SOUS la colonne de l'appel, comme le toucher de la
 * scène vidéo : un bouton ou une vignette touchés répondent toujours, seul l'espace libre arrive ici. Muet pour TalkBack,
 * qui ne range jamais les contrôles (l'écran ne le pose alors pas).
 */
@Composable
internal fun CallSceneBackgroundTapTarget(onTap: () -> Unit, modifier: Modifier = Modifier) {
    Box(
        modifier
            .fillMaxSize()
            .pointerInput(onTap) { detectTapGestures(onTap = { onTap() }) }
            .clearAndSetSemantics { },
    )
}
