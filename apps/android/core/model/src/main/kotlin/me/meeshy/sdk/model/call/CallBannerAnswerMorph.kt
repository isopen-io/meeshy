package me.meeshy.sdk.model.call

/**
 * Le relais que la bannière laisse au décroché : l'appel qu'il sert, le cadre de la carte dans la fenêtre et son rayon
 * (px tous deux : la vignette les lit dans la même unité).
 */
data class CallBannerArrival(val callId: String, val frame: DockRect, val cornerRadiusPx: Float)

/** Comment la bannière d'appel entrant se retire. */
enum class CallBannerExit { Slide, Fade, HandOff }

/**
 * **Décroché par le bouton vert, la bannière devient la vignette, en morphe et fondu** (#24402, iOS
 * `CallBannerAnswerMorph`, #24388). Lois PURES : la carte laisse son cadre et son rayon à la vignette, qui en part dans
 * la même image et se pose à sa place sur le jeton `morph` du kit, le verre de la carte se fondant en chemin. Seul un
 * appel décroché AVEC ma vidéo relaie (en audio, le bandeau suit) ; « Réduire les animations » : un fondu seul.
 */
object CallBannerAnswerMorph {
    /** La durée du jeton `morph` (iOS 420 ms) : au-delà, un relais que personne n'a pris est retiré. */
    const val DURATION_MILLIS: Long = 420L

    fun arrival(
        callId: String,
        bannerFrame: DockRect,
        cornerRadiusPx: Float,
        answersInVideo: Boolean,
        reduceMotion: Boolean,
    ): CallBannerArrival? =
        if (!answersInVideo || reduceMotion || bannerFrame.width <= 0f || bannerFrame.height <= 0f) {
            null
        } else {
            CallBannerArrival(callId, bannerFrame, cornerRadiusPx)
        }

    /** Le relais ne sert que l'appel pour lequel il a été posé. */
    fun accepts(arrival: CallBannerArrival?, currentCallId: String): CallBannerArrival? =
        arrival?.takeIf { it.callId == currentCallId }

    /** 1 = la carte de la bannière, 0 = la vignette. */
    fun frame(vignette: DockRect, banner: DockRect, progress: Float): DockRect =
        CallDockMorph.frame(vignette, banner, progress)

    fun cornerRadius(vignette: Float, banner: Float, progress: Float): Float =
        CallDockMorph.cornerRadius(vignette, banner, progress)

    /** Le verre de la carte : plein au départ, fondu à l'arrivée. */
    fun veilOpacity(progress: Float): Float = progress.coerceIn(0f, 1f)

    fun bannerExit(handingOff: Boolean, reduceMotion: Boolean): CallBannerExit = when {
        reduceMotion -> CallBannerExit.Fade
        handingOff -> CallBannerExit.HandOff
        else -> CallBannerExit.Slide
    }
}
