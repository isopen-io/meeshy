package me.meeshy.sdk.model.composer

import me.meeshy.sdk.model.waveform.VoiceRecordingSession
import kotlin.math.max

/** Où en est le doigt sur le micro (iOS `RecordingGesturePhase`, #21961). */
public enum class RecordingGesturePhase { IDLE, HOLDING, LOCKED, CANCELLED, SENT }

/** Ce que la barre fait quand la phase change : démarrer la prise, l'annuler, la verrouiller (mains libres) ou l'envoyer. */
public enum class RecordingGestureEffect { START, CANCEL, LOCK, SEND }

/**
 * **Le micro maintenu** — miroir d'iOS `RecordingGestureTrack` (#21961, #24624 ; Android #24433, section I de
 * `docs/product/barre-de-saisie-une-ligne/README.md`) : maintenir enregistre, relâcher envoie, glisser jusqu'au bord
 * de FIN de la rangée annule — le droit en LTR, le gauche en RTL, là où l'indice « Glisser pour annuler » se pose —,
 * glisser vers le haut verrouille. Machine pure et immuable, pilotée par les translations du doigt en dp, lues dans le
 * sens de la LECTURE ([readingX], [me.meeshy.sdk.model.accessibility.ReadingDirection]) ; chaque transition rend au plus
 * un effet, que la barre relaie à l'hôte.
 *
 * Le seuil d'annulation se lit entre le point de départ du doigt et le bord de fin de la rangée, moins une marge : « tout
 * au bout » vaut sur chaque largeur d'écran, et un plancher garde un vrai glissé quand le doigt part près du bord.
 *
 * Relâcher se juge sur la durée que le micro a VRAIMENT enregistrée, jamais sur le temps du doigt ; en deçà de la durée
 * minimale d'un vocal, relâcher n'envoie rien : la prise reste ouverte, mains libres.
 */
public data class RecordingGestureTrack(
    val phase: RecordingGesturePhase = RecordingGesturePhase.IDLE,
    val translationX: Float = 0f,
    val translationY: Float = 0f,
    val isFingerDown: Boolean = false,
    val startX: Float = 0f,
    val rowStart: Float = 0f,
    val rowEnd: Float = 0f,
) {
    public data class Step(val track: RecordingGestureTrack, val effect: RecordingGestureEffect?)

    val cancelDistance: Float get() = cancelDistance(startX = startX, trailingEdge = rowEnd)

    /** Là où est le doigt maintenant, dans l'espace de la rangée. */
    val fingerX: Float get() = startX + translationX

    /** La part du chemin vers l'annulation déjà parcourue, de 0 à 1 : l'indice du bord de fin s'allume à mesure. */
    val cancelProgress: Float
        get() = if (phase == RecordingGesturePhase.HOLDING) (translationX / cancelDistance).coerceIn(0f, 1f) else 0f

    /** La part du chemin vers le verrou déjà parcourue, de 0 à 1 : le cadenas se montre à mesure que le doigt monte. */
    val lockProgress: Float
        get() = if (phase == RecordingGesturePhase.HOLDING) (-translationY / LOCK_DISTANCE_DP).coerceIn(0f, 1f) else 0f

    public fun press(startX: Float, rowStart: Float, rowEnd: Float): Step = Step(
        RecordingGestureTrack(
            phase = RecordingGesturePhase.HOLDING,
            isFingerDown = true,
            startX = startX,
            rowStart = rowStart,
            rowEnd = max(rowStart, rowEnd),
        ),
        RecordingGestureEffect.START,
    )

    public fun drag(dx: Float, dy: Float): Step {
        if (phase != RecordingGesturePhase.HOLDING) return Step(this, null)
        val moved = copy(translationX = dx, translationY = dy)
        return when {
            dx >= cancelDistance -> Step(moved.copy(phase = RecordingGesturePhase.CANCELLED), RecordingGestureEffect.CANCEL)
            dy <= -LOCK_DISTANCE_DP -> Step(moved.copy(phase = RecordingGesturePhase.LOCKED), RecordingGestureEffect.LOCK)
            else -> Step(moved, null)
        }
    }

    public fun release(recordedSeconds: Double): Step {
        val lifted = copy(isFingerDown = false, translationX = 0f, translationY = 0f)
        return when (phase) {
            RecordingGesturePhase.HOLDING ->
                if (recordedSeconds >= MINIMUM_HOLD_SECONDS) {
                    Step(lifted.copy(phase = RecordingGesturePhase.SENT), RecordingGestureEffect.SEND)
                } else {
                    Step(lifted.copy(phase = RecordingGesturePhase.LOCKED), RecordingGestureEffect.LOCK)
                }
            RecordingGesturePhase.LOCKED -> Step(lifted, null)
            else -> Step(lifted.copy(phase = RecordingGesturePhase.IDLE), null)
        }
    }

    /** Le système a repris le geste (appel entrant, volet de notifications) : la prise reste ouverte plutôt que de partir. */
    public fun interrupt(): Step {
        if (!isFingerDown) return Step(this, null)
        val lifted = copy(isFingerDown = false, translationX = 0f, translationY = 0f)
        if (phase != RecordingGesturePhase.HOLDING) return Step(lifted, null)
        return Step(lifted.copy(phase = RecordingGesturePhase.LOCKED), RecordingGestureEffect.LOCK)
    }

    /**
     * La prise est finie, quel que soit le chemin (×, ■, Envoyer, plafond, arrière-plan). Un doigt encore posé ne rejoue
     * rien : son relâcher n'envoie pas, et il ne relance pas de prise.
     */
    public fun recordingEnded(): RecordingGestureTrack =
        if (isFingerDown) copy(phase = RecordingGesturePhase.IDLE, translationX = 0f, translationY = 0f) else RecordingGestureTrack()

    public companion object {
        /** À cette distance du bord de fin de la rangée, le doigt annule. */
        public const val EDGE_INSET_DP: Float = 24f

        /** Le glissé le plus court qui annule, quel que soit le départ. */
        public const val MINIMUM_CANCEL_DISTANCE_DP: Float = 80f
        public const val LOCK_DISTANCE_DP: Float = 70f

        /** La durée minimale d'un vocal : en deçà, relâcher garde la prise. */
        public const val MINIMUM_HOLD_SECONDS: Double = VoiceRecordingSession.MINIMUM_SENDABLE_SECONDS

        public fun cancelDistance(startX: Float, trailingEdge: Float): Float =
            max(trailingEdge - EDGE_INSET_DP - startX, MINIMUM_CANCEL_DISTANCE_DP)

        /**
         * Le doigt lu dans le sens de la LECTURE de la rangée [rowStart]–[rowEnd] (coordonnées d'écran) : l'écran lui-même
         * en LTR, son miroir en RTL. Le bord de fin — celui qui annule — est alors toujours `rowEnd` pour la machine.
         */
        public fun readingX(screenX: Float, rowStart: Float, rowEnd: Float, rtl: Boolean): Float =
            if (rtl) rowStart + rowEnd - screenX else screenX

        /**
         * Qui prend le doigt posé sur la rangée (iOS `ComposerRowDragRoute`) : un appui parti du micro, hors prise, est
         * un maintien ; tout autre doigt est laissé au champ et aux boutons. Le maître est élu au premier contact et le
         * reste jusqu'au relâcher.
         */
        public fun claims(startsOnMic: Boolean, isRecording: Boolean): Boolean = startsOnMic && !isRecording
    }
}
