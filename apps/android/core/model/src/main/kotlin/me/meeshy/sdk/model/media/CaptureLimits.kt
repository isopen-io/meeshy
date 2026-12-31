package me.meeshy.sdk.model.media

import kotlin.math.ceil

/**
 * Les plafonds d'un enregistrement fait DANS l'application (#21184) — miroir de `packages/shared/types/capture-limits.ts`.
 * La voix du fil et la vidéo filmée par la caméra du fil s'arrêtent seules ; un fichier choisi ou collé n'a pas de durée
 * maximale.
 */
object CaptureLimits {
    const val VOICE_RECORDING_MAX_SECONDS: Double = 75.0
    const val CAPTURED_VIDEO_MAX_SECONDS: Double = 300.0
    const val COUNTDOWN_SECONDS: Double = 10.0
}

/** Ce qu'un battement d'horloge d'une prise plafonnée demande : rien, l'entrée dans le compte à rebours, ou l'arrêt. */
enum class CaptureLimitTick { NONE, COUNTDOWN_ENTERED, LIMIT_REACHED }

/** La loi du compte à rebours : le temps restant se montre sur les dix dernières secondes, la prise s'arrête au plafond. */
object CaptureLimitLaw {

    fun remainingSeconds(elapsedSeconds: Double, limitSeconds: Double): Int? {
        if (elapsedSeconds < limitSeconds - CaptureLimits.COUNTDOWN_SECONDS) return null
        return ceil(limitSeconds - elapsedSeconds).toInt().coerceAtLeast(0)
    }

    fun reached(elapsedSeconds: Double, limitSeconds: Double): Boolean = elapsedSeconds >= limitSeconds

    /** La part du plafond déjà prise, de 0 à 1 (iOS `CaptureCountdown.fraction`) ; sans plafond, rien à dessiner. */
    fun fraction(elapsedSeconds: Double, limitSeconds: Double?): Float? {
        if (limitSeconds == null || limitSeconds <= 0.0 || !elapsedSeconds.isFinite()) return null
        return (elapsedSeconds / limitSeconds).coerceIn(0.0, 1.0).toFloat()
    }

    fun entersCountdown(previousSeconds: Double, currentSeconds: Double, limitSeconds: Double): Boolean =
        remainingSeconds(previousSeconds, limitSeconds) == null && remainingSeconds(currentSeconds, limitSeconds) != null

    /** Un battement de [previousSeconds] à [currentSeconds] ; sans plafond ([limitSeconds] nul), la prise court librement. */
    fun onTick(previousSeconds: Double, currentSeconds: Double, limitSeconds: Double?): CaptureLimitTick = when {
        limitSeconds == null -> CaptureLimitTick.NONE
        reached(currentSeconds, limitSeconds) -> CaptureLimitTick.LIMIT_REACHED
        entersCountdown(previousSeconds, currentSeconds, limitSeconds) -> CaptureLimitTick.COUNTDOWN_ENTERED
        else -> CaptureLimitTick.NONE
    }
}
