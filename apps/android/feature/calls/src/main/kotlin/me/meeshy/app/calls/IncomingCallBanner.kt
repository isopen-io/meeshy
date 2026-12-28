package me.meeshy.app.calls

import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.map
import me.meeshy.sdk.model.call.CallBannerAnswerMorph
import me.meeshy.sdk.model.call.IncomingPreAnswer
import me.meeshy.sdk.model.call.effects.CallEffectsModeRule
import me.meeshy.sdk.theme.DynamicColorGenerator
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.component.permission.PermissionFlowHost
import me.meeshy.ui.theme.hexColor

/**
 * **L'hôte de la grande bannière de l'appel qui sonne au premier plan** (#23185, iOS `CallInAppBannerView` +
 * `IncomingCallAnswer`). Il tient les choix d'avant le décroché (micro, caméra : rien ne part au pair avant la
 * réponse) et DÉCROCHE EN PLACE — permissions tranchées ici, sans détour par l'écran plein ni sonde réseau : l'appel
 * part aussitôt et prend sa forme réduite ([onAnswered] : audio ⇒ bandeau, vidéo ⇒ vignette). Tirée vers le bas,
 * la bannière décroche de même puis [onOpenFullScreen], l'écran d'appel partant du cadre étiré ([CallBannerHandoff]) ; touchée à l'aperçu de l'appelant, elle [onOpenFullScreen] SANS
 * décrocher (iOS `expand` : l'appel sonne en grand, l'écran entrant tranche) ; poussée vers le haut, elle [onStow] sans refuser.
 * Décroché en vidéo par le bouton vert, elle remet le cadre de sa carte à la vignette ([CallBannerAnswerHandoff], #24402).
 * « Message » refuse en écrivant dans la conversation de l'appel, sous son régime (#13832), comme l'écran entrant.
 */
@Composable
fun IncomingCallBanner(
    viewModel: CallViewModel,
    shown: Boolean,
    onAnswered: (CallBannerReduction) -> Unit,
    onOpenFullScreen: () -> Unit,
    onStow: () -> Unit,
    modifier: Modifier = Modifier,
    declineReply: CallDeclineReplyViewModel = hiltViewModel(),
) {
    // Le nom et le média seulement : le chrono de l'appel (1 Hz) ne recompose pas la racine.
    val caller by remember(viewModel) { viewModel.state.map { it.peerName to it.isVideoCall }.distinctUntilChanged() }
        .collectAsStateWithLifecycle(initialValue = viewModel.state.value.let { it.peerName to it.isVideoCall })
    val peer by viewModel.peerVisual.collectAsStateWithLifecycle()
    val config = viewModel.activeConfig
    val (callerName, isVideo) = caller
    val permissionGate = rememberCallPermissionGate()
    var choice by remember(config.callId) { mutableStateOf(IncomingPreAnswer()) }
    var replying by remember(config.callId) { mutableStateOf(false) }
    val replyTarget = CallDeclineReplyTarget.of(config)
    // Le filtre est un choix d'avant le décroché : il règle MON image et ne part qu'avec la réponse (iOS `videoFilterConfig`).
    val effects = hiltViewModel<CallEffectsViewModel>().effects
    val filterConfig by effects.config.collectAsStateWithLifecycle()
    // L'aperçu de l'appelant : sa vidéo n'existe que si lui l'a consentie (CallPreviewConsentStore), sinon l'avatar reste.
    // Petite surface posée sur l'écran en cours, qui peut jouer sa propre vidéo : elle passe au-dessus (`overlay`).
    val preview by viewModel.previewUi.collectAsStateWithLifecycle()
    val previewTrack = preview.video
    val callerPreview: (@Composable () -> Unit)? = previewTrack?.let { track ->
        @Composable { VideoRenderer(track = track, eglContext = viewModel.eglBaseContext, modifier = Modifier.fillMaxSize(), overlay = true) }
    }
    // Le même visage tapisse la carte (iOS `CallPreviewBackdrop`) : une `TextureView`, qui prend la forme et le voile de
    // la carte là où une `SurfaceView` percerait la fenêtre.
    val callerBackdrop: (@Composable (Modifier) -> Unit)? = previewTrack?.let { track ->
        @Composable { backdropModifier: Modifier ->
            CallLiveFrameVideo(CallLiveFrameVideoSource(track, isMirrored = false), viewModel.eglBaseContext, backdropModifier)
        }
    }

    val reduceMotion = LocalReduceMotion.current
    // Un relais que la vignette n'a pas pris à sa parution ne doit pas servir une réduction plus tardive du même appel.
    val relayed = CallBannerAnswerHandoff.arrival
    LaunchedEffect(relayed) {
        if (relayed != null) {
            delay(CallBannerAnswerMorph.DURATION_MILLIS)
            CallBannerAnswerHandoff.clear()
        }
    }

    val answer: (card: CallBannerOrigin?, then: (CallBannerReduction) -> Unit) -> Unit = { card, then ->
        val asked = choice
        viewModel.answerWithMicrophoneMuted(asked.answersMuted)
        permissionGate.answerIncoming(isVideo = CallInAppBannerRule.asksCamera(asked, isVideo)) { decision ->
            val landing = CallInAppBannerRule.landing(asked, isVideo, decision)
            // Posé AVANT de décrocher : la carte s'en va et la vignette paraît dans la même image.
            card?.let {
                CallBannerAnswerMorph.arrival(
                    callId = config.callId,
                    bannerFrame = it.frame,
                    cornerRadiusPx = it.cornerRadiusPx,
                    answersInVideo = landing == CallBannerReduction.Vignette,
                    reduceMotion = reduceMotion,
                )
            }?.let(CallBannerAnswerHandoff::post)
            if (asked.route(isVideo) == IncomingPreAnswer.Route.WithoutVideo) {
                answerWithoutVideo(viewModel, decision)
            } else {
                answerIncoming(viewModel, decision)
            }
            landing?.let(then)
        }
    }

    CallInAppBanner(
        visible = shown,
        callerName = callerName,
        peerAvatarUrl = peer.avatarUrl,
        isVideo = isVideo,
        choice = choice,
        actions = CallInAppBannerActions(
            onAnswer = { card -> answer(card, onAnswered) },
            onDecline = viewModel::decline,
            onStow = onStow,
            onOpen = { origin ->
                answer(null) {
                    origin?.let(CallBannerHandoff::post)
                    onOpenFullScreen()
                }
            },
            onExpand = onOpenFullScreen,
            onToggleMicrophone = { choice = choice.togglingMicrophone() },
            onToggleCamera = { choice = choice.togglingCamera() },
            onMessage = replyTarget?.let { { replying = true } },
            onApplyFilter = { preset -> effects.apply(CallEffectsModeRule.applying(preset, filterConfig)) },
            onToggleSound = viewModel::togglePreviewSound,
        ),
        selectedFilter = CallEffectsModeRule.colorSelection(filterConfig),
        callerPreview = callerPreview,
        callerBackdrop = callerBackdrop,
        soundOffered = preview.offersSound,
        soundAudible = preview.isAudible,
        modifier = modifier.statusBarsPadding(),
    )

    if (shown && replying && replyTarget != null) {
        CallDeclineSheet(
            reduceMotion = reduceMotion,
            onSend = { text ->
                replying = false
                declineReply.send(replyTarget.peerId, replyTarget.conversationId, text)
                viewModel.decline()
            },
            onDismiss = { replying = false },
        )
    }
    permissionGate.flow?.let { flow ->
        PermissionFlowHost(flow, accent = hexColor(DynamicColorGenerator.colorForName(config.peerId.ifBlank { config.peerName })))
    }
}
