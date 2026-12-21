package me.meeshy.app.calls

import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import me.meeshy.feature.calls.R
import dagger.Binds
import dagger.Module
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import dagger.multibindings.IntoSet
import me.meeshy.sdk.model.call.CallCaptureKind
import me.meeshy.sdk.model.call.CallChromeElement
import me.meeshy.sdk.model.call.CallTopBanner
import me.meeshy.sdk.model.call.CallTopBannerStack
import me.meeshy.sdk.model.call.CallVerticalEdge
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshyPalette
import javax.inject.Inject
import javax.inject.Singleton

/**
 * #16665 — R1 : la puce « Karim a fait une capture d’écran » ou « Karim enregistre l’écran » (#24123 : les deux sortes ne
 * se confondent pas), 44 dp, un petit anneau blanc puis la phrase, sur le verre teinté rouge du kit, la recette même du
 * bandeau « Écran partagé » (#17963, R1.2 ; iOS `CallCaptureAlertCapsule`), par l'unique entrée du verre de l'appel
 * ([CallGlassPlate]). Aucun bouton. TalkBack l'annonce.
 */
@Composable
internal fun CallCaptureCapsule(name: String, kind: CallCaptureKind, modifier: Modifier = Modifier) {
    val text = stringResource(captureAlertPhrase(kind), name)
    CallGlassPlate(
        modifier = modifier.semantics {
            contentDescription = text
            liveRegion = LiveRegionMode.Assertive
        },
        shape = CircleShape,
        tint = MeeshyPalette.Error.copy(alpha = BANNER_TINT_ALPHA),
    ) {
        Row(
            modifier = Modifier
                .height(44.dp)
                .padding(horizontal = 14.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Box(Modifier.size(10.dp).border(2.dp, Color.White, CircleShape))
            Text(
                text = text,
                color = Color.White,
                fontSize = 13.sp,
                fontWeight = FontWeight.SemiBold,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.clearAndSetSemantics { },
            )
        }
    }
}

/** #24123 — la phrase de la puce : une capture ponctuelle n'est jamais dite comme un enregistrement d'écran (iOS `alert(name:kind:)`). */
internal fun captureAlertPhrase(kind: CallCaptureKind): Int =
    if (kind == CallCaptureKind.SCREENSHOT) R.string.call_capture_alert_screenshot else R.string.call_capture_alert_recording

/** Qui la capsule nomme, et ce qu'elle en dit : un visage non vide tant qu'une capture est montrée, `null` sinon. */
private data class CaptureFace(val name: String, val kind: CallCaptureKind)

/**
 * R1.1 · R1.6 — la puce de capture est le troisième maillon de la pile des bandeaux du haut ([CallTopBannerStack]), après le
 * partage et l'enregistrement : elle se range sous eux au lieu de les recouvrir, et le cadre en direct descend sous elle. Elle
 * arrive du haut et y repart ([CallBannerPresence]), en audio comme en vidéo, en duo comme en groupe, et elle se range au premier
 * toucher AVEC les bannières (`CallChromeElement.CaptureAlert`, loi 11, #17963), par le même chemin que le bandeau de partage, et
 * revient au second ; « Réduire les animations » : un fondu. Sous TalkBack, rien ne se range. Sa fenêtre de 5 s court pendant
 * qu'elle est rangée. Elle dit sa hauteur à ma vignette, qui descend d'autant (R1.5). Absente de la fenêtre d'image dans l'image
 * (iOS `CallTopBannerStackView`). Celui qui capture ne la voit jamais : sa capture n'entre qu'à son journal (R1.8).
 */
@Singleton
class CallCaptureBannerOverlay @Inject constructor() : CallOverlay {
    override val id: String = "call-capture-alert"
    override val slot: CallOverlaySlot = CallOverlaySlot.TopBanner
    override val priority: Int = CallTopBannerStack.priority(CallTopBanner.Capture)

    @Composable
    override fun Content(context: CallOverlayContext) {
        val state = context.state
        val face = if (state.isPeerScreenCapturing && !context.inPip) {
            CaptureFace(state.peerScreenCapturerName.ifBlank { state.peerName }, state.peerScreenCaptureKind)
        } else {
            null
        }
        CallBannerPresence(face) { shown ->
            CallChromeFade(
                isVisible = context.chrome.isVisible(CallChromeElement.CaptureAlert),
                onRevive = context.onChromeRevive,
                stowsToward = CallVerticalEdge.Top,
                edgeMargin = CallTopBannerStack.HEADER_ROW_CLEARANCE_DP.dp,
            ) {
                CallCaptureCapsule(
                    name = shown.name,
                    kind = shown.kind,
                    modifier = Modifier
                        .padding(horizontal = CallTopBannerStack.HORIZONTAL_MARGIN_DP.dp)
                        .padding(top = CallTopBannerStack.GAP_DP.dp)
                        .reportsTopBannerHeight(CallTopBanner.Capture),
                )
            }
        }
    }
}

@Module
@InstallIn(SingletonComponent::class)
interface CallCaptureBannerModule {
    @Binds
    @IntoSet
    fun bindCaptureBannerOverlay(impl: CallCaptureBannerOverlay): CallOverlay
}

/**
 * « Karim · a fait une capture d’écran · 12:40 » : le pseudo et son point à SA couleur, la phrase et l'heure
 * à l'encre secondaire, sur une ligne. Partagée par le bandeau vivant et le journal d'après l'appel.
 */
internal fun captureSentence(name: String, nameColor: Color, phrase: String, elapsed: String?, ink: Color): AnnotatedString =
    buildAnnotatedString {
        if (name.isNotBlank()) {
            withStyle(SpanStyle(color = nameColor, fontWeight = FontWeight.SemiBold)) { append("$name · ") }
        }
        withStyle(SpanStyle(color = ink)) { append(listOfNotNull(phrase, elapsed).joinToString(" · ")) }
    }

/**
 * One capture line, with its spoken form — #24130 : its ICON first (decorative, the line reads by its text), then
 * « Name · phrase · time ». The live journal, the captions band, the call detail and the journal under the bubble all
 * draw their capture lines here.
 */
@Composable
internal fun CallCaptureLine(name: String, nameColor: Color, kind: CallCaptureKind, elapsed: String?, ink: Color) {
    val phrase = stringResource(captureKindPhrase(kind))
    val spoken = listOfNotNull(name.takeIf { it.isNotBlank() }, phrase, elapsed).joinToString(", ")
    Row(
        modifier = Modifier.fillMaxWidth().clearAndSetSemantics { contentDescription = spoken },
        horizontalArrangement = Arrangement.spacedBy(6.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(captureKindIcon(kind), contentDescription = null, tint = ink, modifier = Modifier.size(CAPTURE_LINE_ICON))
        Text(
            text = captureSentence(name, nameColor, phrase, elapsed, ink),
            style = MaterialTheme.typography.bodyMedium,
        )
    }
}

private val CAPTURE_LINE_ICON = 16.dp

internal fun captureKindPhrase(kind: CallCaptureKind): Int = when (kind) {
    CallCaptureKind.SCREENSHOT -> R.string.call_capture_journal_screenshot
    CallCaptureKind.RECORDING -> R.string.call_capture_journal_recording
    CallCaptureKind.CALL_RECORDING_STARTED -> R.string.call_capture_journal_call_recording_started
    CallCaptureKind.CALL_RECORDING_STOPPED -> R.string.call_capture_journal_call_recording_stopped
    CallCaptureKind.RECORDING_STOPPED -> R.string.call_capture_journal_recording_stopped
    CallCaptureKind.SCREEN_SHARE_STARTED -> R.string.call_capture_journal_screen_share_started
    CallCaptureKind.SCREEN_SHARE_STOPPED -> R.string.call_capture_journal_screen_share_stopped
    CallCaptureKind.AUDIO_OFF -> R.string.call_capture_journal_audio_off
    CallCaptureKind.AUDIO_ON -> R.string.call_capture_journal_audio_on
    CallCaptureKind.VIDEO_OFF -> R.string.call_capture_journal_video_off
    CallCaptureKind.VIDEO_ON -> R.string.call_capture_journal_video_on
}

/**
 * #24130 — the Material equivalent of each kind's symbol (iOS SF Symbols, web Phosphor): the camera for a screenshot, the
 * record ring and its stop, the screen shared (the call's share glyph) and its cancel, the filled record and stop of the
 * consented call recording, the mic and the camera with and without their slash.
 */
internal fun captureKindIcon(kind: CallCaptureKind): ImageVector = when (kind) {
    CallCaptureKind.SCREENSHOT -> MeeshyIcons.Camera
    CallCaptureKind.RECORDING -> MeeshyIcons.RecordRing
    CallCaptureKind.RECORDING_STOPPED -> MeeshyIcons.StopCircleOutlined
    CallCaptureKind.SCREEN_SHARE_STARTED -> MeeshyIcons.FlipToFront
    CallCaptureKind.SCREEN_SHARE_STOPPED -> MeeshyIcons.StopScreenShare
    CallCaptureKind.CALL_RECORDING_STARTED -> MeeshyIcons.Record
    CallCaptureKind.CALL_RECORDING_STOPPED -> MeeshyIcons.StopCircle
    CallCaptureKind.AUDIO_OFF -> MeeshyIcons.MicOff
    CallCaptureKind.AUDIO_ON -> MeeshyIcons.Mic
    CallCaptureKind.VIDEO_OFF -> MeeshyIcons.VideoOff
    CallCaptureKind.VIDEO_ON -> MeeshyIcons.Video
}

/** Who a live capture names: me, or the peer (the roster name in a group arrives with the name of the duo). */
internal fun liveCaptureName(capture: CallLiveCapture, selfId: String?, youLabel: String, peerName: String): String = when {
    !capture.kind.namesCapturer -> ""
    capture.isLocal -> youLabel
    selfId != null && capture.userId == selfId -> youLabel
    else -> capture.name.ifBlank { peerName }
}
