package me.meeshy.app.chat

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.expandVertically
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.shrinkVertically
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.pointer.AwaitPointerEventScope
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.PointerId
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.boundsInWindow
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.positionInWindow
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.unit.LayoutDirection
import kotlin.coroutines.cancellation.CancellationException
import me.meeshy.sdk.model.composer.ComposerHoldCapsuleLaw
import me.meeshy.sdk.model.composer.ComposerVoiceBandLaw
import me.meeshy.sdk.model.composer.RecordingGestureEffect
import me.meeshy.sdk.model.accessibility.ReadingDirection
import me.meeshy.sdk.model.composer.RecordingGestureTrack
import me.meeshy.ui.component.kit.ProvideMeeshyGlassNesting
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.component.recording.ComposerHoldCapsule
import me.meeshy.ui.component.recording.ComposerVoiceBand
import me.meeshy.ui.motion.meeshyEnter
import me.meeshy.ui.motion.meeshyExit
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.theme.MeeshyTheme

/**
 * Le doigt sur le micro (iOS `composerRecordingHold`, #21961 ; Android #24433), lu par la bande vocale et la capsule.
 * La place du micro à l'écran est relevée en coordonnées de FENÊTRE, comme le doigt : seul un appui qui y COMMENCE
 * démarre une prise.
 */
@Stable
internal class ComposerHoldState {
    var track: RecordingGestureTrack by mutableStateOf(RecordingGestureTrack())
    internal var micBounds: Rect? = null
    internal var rowOrigin: Offset = Offset.Zero
    internal var rowWidth: Float = 0f
}

/** La prise finie par un autre chemin (×, ■, Envoyer, plafond, arrière-plan) remet le geste au repos. */
@Composable
internal fun rememberComposerHold(isRecording: Boolean): ComposerHoldState {
    val state = remember { ComposerHoldState() }
    LaunchedEffect(isRecording) { if (!isRecording) state.track = state.track.recordingEnded() }
    return state
}

/** Le micro ne porte aucun geste lui-même : il dit où il est (iOS `ComposerMicHoldDoor`). */
internal fun Modifier.composerMicHoldDoor(state: ComposerHoldState): Modifier =
    onGloballyPositioned { state.micBounds = it.boundsInWindow() }

/**
 * **La zone de maintien** (iOS `ComposerRecordingHoldArea`) : posée sur le CONTENEUR de la rangée, jamais sur le micro —
 * le micro quitte le champ dès que la prise démarre, et un geste posé sur un nœud retiré s'arrêterait sans jamais rendre
 * son relâcher. Un appui parti du micro, hors prise, est pris dès la passe initiale ([RecordingGestureTrack.claims]) ; tout
 * autre doigt est laissé au champ et aux boutons. Le système qui reprend le geste (annulation) verrouille la prise plutôt
 * que de l'envoyer. Le doigt se lit dans le sens de la LECTURE : en RTL, le bord de fin — celui qui annule, où la plaque
 * pose « Glisser pour annuler » — est le bord gauche.
 */
@Composable
internal fun rememberComposerHoldArea(
    state: ComposerHoldState,
    isRecording: Boolean,
    recordedSeconds: () -> Double,
    onEffect: (RecordingGestureEffect) -> Unit,
): Modifier {
    val recording by rememberUpdatedState(isRecording)
    val recorded by rememberUpdatedState(recordedSeconds)
    val play by rememberUpdatedState(onEffect)
    val rtl by rememberUpdatedState(LocalLayoutDirection.current == LayoutDirection.Rtl)
    return remember(state) {
        fun advance(step: RecordingGestureTrack.Step) {
            state.track = step.track
            step.effect?.let(play)
        }
        Modifier
            .onGloballyPositioned {
                state.rowOrigin = it.positionInWindow()
                state.rowWidth = it.size.width.toFloat()
            }
            .pointerInput(state) {
                awaitEachGesture {
                    val down = awaitFirstDown(requireUnconsumed = false, pass = PointerEventPass.Initial)
                    val at = down.position + state.rowOrigin
                    val startsOnMic = state.micBounds?.contains(at) == true
                    if (!RecordingGestureTrack.claims(startsOnMic = startsOnMic, isRecording = recording)) return@awaitEachGesture
                    down.consume()
                    val left = state.rowOrigin.x
                    val right = left + state.rowWidth
                    val startX = RecordingGestureTrack.readingX(screenX = at.x, rowStart = left, rowEnd = right, rtl = rtl)
                    advance(state.track.press(startX = startX / density, rowStart = left / density, rowEnd = right / density))
                    val lifted = try {
                        followUntilLift(down.id) { moved ->
                            // En coordonnées de fenêtre : la bande qui monte au-dessus de la rangée déplace son origine
                            // sous le doigt, et un repère local mangerait la translation du verrou (iOS : espace global).
                            val delta = moved + state.rowOrigin - at
                            advance(state.track.drag(dx = ReadingDirection.readingDelta(delta.x, rtl) / density, dy = delta.y / density))
                        }
                    } catch (cancelled: CancellationException) {
                        advance(state.track.interrupt())
                        throw cancelled
                    }
                    advance(if (lifted) state.track.release(recordedSeconds = recorded()) else state.track.interrupt())
                }
            }
    }
}

/**
 * Suit le doigt [id] jusqu'à ce qu'il se lève : `true` pour un vrai relâcher, `false` pour un geste repris par le système
 * (l'annulation de Compose livre un « levé » déjà consommé) ou un doigt perdu.
 */
private suspend fun AwaitPointerEventScope.followUntilLift(id: PointerId, onMove: (Offset) -> Unit): Boolean {
    while (true) {
        val change = awaitPointerEvent(PointerEventPass.Initial).changes.firstOrNull { it.id == id } ?: return false
        val cancelled = change.isConsumed
        change.consume()
        if (!change.pressed) return !cancelled
        onMove(change.position)
    }
}

/**
 * **La ligne reste vivante pendant une prise** (section I, iOS `composerRow` + `ComposerHoldCapsuleMorph`, #24433) : la
 * bande vocale monte au-dessus de [formatBar] et de [row] ; tant que le doigt tient le micro et que la prise tourne, UNE
 * plaque de verre couvre la bande ET la rangée (#24717), qui restent dans l'arbre, transparentes et tues au lecteur
 * d'écran, pour garder le focus du champ et la hauteur de la barre. La zone de maintien couvre l'ensemble : le doigt qui
 * glisse vers le haut, au-dessus de la rangée, reste suivi. La prise (durée, niveaux) n'est lue que par la bande et la
 * plaque, dans leur propre portée : un tick du métronome ne rejoue ni cette ligne, ni la rangée, ni le champ.
 */
@Composable
internal fun ComposerVoiceLine(
    voice: ComposerVoiceHandle,
    hold: ComposerHoldState,
    onHoldEffect: (RecordingGestureEffect) -> Unit,
    accentColor: Color,
    formatBar: @Composable () -> Unit,
    row: @Composable () -> Unit,
) {
    val reduce = LocalReduceMotion.current
    val recorded = voice.session
    val area = rememberComposerHoldArea(hold, voice.isRecording, { recorded().elapsedSeconds }, onHoldEffect)
    val track = hold.track
    val morphs = ComposerHoldCapsuleLaw.morphs(track, recording = voice.isRecording)
    Box(area) {
        Column(if (morphs) Modifier.alpha(0f).clearAndSetSemantics {} else Modifier) {
            AnimatedVisibility(
                visible = voice.isRecording,
                enter = meeshyEnter(reduce, fadeIn() + expandVertically(expandFrom = Alignment.Bottom)),
                exit = meeshyExit(reduce, fadeOut() + shrinkVertically(shrinkTowards = Alignment.Bottom)),
            ) {
                LiveVoiceBand(voice, mark = ComposerVoiceBandLaw.mark(fingerDown = track.isFingerDown, phase = track.phase))
            }
            formatBar()
            // La ligne flotte dans son propre verre, qu'une plaque soit derrière elle ou non (#25712).
            ProvideMeeshyGlassNesting(nested = false, content = row)
        }
        AnimatedVisibility(
            visible = morphs,
            modifier = Modifier.matchParentSize(),
            enter = meeshyEnter(reduce, fadeIn()),
            exit = meeshyExit(reduce, fadeOut()),
        ) {
            LiveHoldCapsule(voice, track, accentColor = if (MeeshyTheme.isDark) Color.White else accentColor)
        }
    }
}

/** La bande lit la prise dans SA portée : elle seule se recompose à chaque tick du métronome. */
@Composable
private fun LiveVoiceBand(voice: ComposerVoiceHandle, mark: ComposerVoiceBandLaw.Mark) {
    ComposerVoiceBand(session = voice.shownSession(), mark = mark, onStop = voice.finish, limitSeconds = voice.limitSeconds)
}

/** La plaque du maintien lit la prise dans SA portée, comme la bande. */
@Composable
private fun LiveHoldCapsule(voice: ComposerVoiceHandle, track: RecordingGestureTrack, accentColor: Color) {
    ComposerHoldCapsule(
        hold = track,
        session = voice.shownSession(),
        accentColor = accentColor,
        limitSeconds = voice.limitSeconds,
        modifier = Modifier.padding(
            start = MeeshySpacing.sm,
            top = MeeshySpacing.xs,
            end = MeeshySpacing.sm,
            bottom = MeeshySpacing.smPlus,
        ),
    )
}
