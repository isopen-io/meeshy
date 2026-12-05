package me.meeshy.sdk.model.fullscreen

import kotlin.time.Duration

/** Ce que porte le centre d'une vidéo plein écran : lecture/pause cerclée, attente, ou « Réessayer ». */
public enum class VideoStageCenter { PlayPause, Waiting, Retry }

/** L'état de repos d'une vidéo plein écran arrivée au bout. */
public data class VideoStageRest(
    val paused: Boolean,
    val controlsShown: Boolean,
    val positionMs: Long,
    val fraction: Float,
)

/**
 * La scène d'une vidéo plein écran (message, commentaire, galerie du fil) : elle ne reboucle pas (iOS
 * `manager.shouldLoop = false` hors réels), son chrome s'efface pendant la fenêtre flottante et pendant le glissement de
 * fermeture, et son horloge ne se redessine qu'à la seconde.
 */
public object VideoStageLaw {
    public const val LOOPS: Boolean = false

    /** Au bout : en pause, au début, commandes montrées — le bouton central revient et invite à relire. */
    public fun ended(): VideoStageRest = VideoStageRest(paused = true, controlsShown = true, positionMs = 0L, fraction = 0f)

    public fun chromeShown(controlsShown: Boolean, inPip: Boolean, dragging: Boolean): Boolean =
        controlsShown && !inPip && !dragging

    public fun isDragging(dragOffset: Float): Boolean = dragOffset != 0f

    /** Le trajet du glissement de fermeture, de 0 (au repos) à 1 (au seuil) : le fond s'éclaircit d'autant. */
    public fun dragFraction(dragOffset: Float, dismissDistance: Float): Float =
        if (dismissDistance <= 0f) 0f else (dragOffset / dismissDistance).coerceIn(0f, 1f)

    /** L'opacité du bouton central et de son anneau : celle de leur fondu, estompée du trajet du glissement. */
    public fun centerAlpha(shown: Float, dragOffset: Float, dismissDistance: Float): Float {
        return (shown * (1f - dragFraction(dragOffset, dismissDistance))).coerceIn(0f, 1f)
    }

    /**
     * Une vidéo plein écran sort (Enregistrer, Partager) seulement si sa fenêtre n'est pas sécurisée, si son porteur
     * laisse sortir ses pièces, et si son adresse est distante : une copie locale est déjà sur l'appareil.
     */
    public fun mayExport(secure: Boolean, carrierAllows: Boolean, url: String): Boolean =
        !secure && carrierAllows && (url.startsWith("https://", ignoreCase = true) || url.startsWith("http://", ignoreCase = true))

    public fun clockMoved(shownMs: Long, liveMs: Long): Boolean = shownMs / 1_000L != liveMs / 1_000L

    /** Un échec gagne sur l'attente : une vidéo illisible propose de réessayer, elle ne tourne pas sans fin. */
    public fun center(buffering: Boolean, failed: Boolean): VideoStageCenter = when {
        failed -> VideoStageCenter.Retry
        buffering -> VideoStageCenter.Waiting
        else -> VideoStageCenter.PlayPause
    }

    /** L'anneau et son pourcentage disent l'AVANCEMENT : ils se taisent tant que rien n'avance. */
    public fun showsProgress(center: VideoStageCenter): Boolean = center == VideoStageCenter.PlayPause

    /** Une attente ou un échec reste à l'écran : le centre ne s'efface pas avec la lecture. */
    public fun centerStays(center: VideoStageCenter): Boolean = center != VideoStageCenter.PlayPause

    /**
     * Le délai d'effacement du chrome d'une vidéo plein écran : celui du plein écran audio
     * ([AudioFullscreenChromeTiming], jamais sous un lecteur d'écran), armé seulement pendant une lecture qui avance —
     * ni en pause, ni sous le doigt, ni pendant le glissement de fermeture, ni tant qu'elle charge ou a échoué.
     */
    public fun autoHideDelay(
        chrome: FullscreenChromeState,
        paused: Boolean,
        scrubbing: Boolean,
        dragging: Boolean,
        center: VideoStageCenter,
        screenReaderRunning: Boolean,
    ): Duration? {
        val advancing = !paused && !scrubbing && !dragging && center == VideoStageCenter.PlayPause
        return AudioFullscreenChromeTiming.autoHideDelay(chrome, advancing, screenReaderRunning)
    }
}

/** Le pouce de la piste d'une vidéo plein écran : posé au bout de la partie jouée, il grossit sous le doigt. */
public object VideoScrubThumb {
    public const val RADIUS_DP: Float = 6f
    public const val PRESSED_SCALE: Float = 1.25f

    public fun scale(pressed: Boolean): Float = if (pressed) PRESSED_SCALE else 1f

    public fun centerX(fraction: Float, width: Float, rtl: Boolean): Float {
        val played = width * (if (fraction.isNaN()) 0f else fraction.coerceIn(0f, 1f))
        return if (rtl) width - played else played
    }
}
