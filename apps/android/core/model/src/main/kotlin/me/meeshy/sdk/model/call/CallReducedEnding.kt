package me.meeshy.sdk.model.call

import me.meeshy.sdk.model.accessibility.MotionSpecs

/**
 * #24395 — l'autre raccroche pendant que l'appel est réduit : la vignette DIT la fin, puis se résorbe vers son bord
 * (miroir d'iOS `CallReducedEnding`, #24389). Elle disparaissait d'une image : l'appel quittait ses statuts réductibles
 * dès `ENDED`. Elle garde désormais sa place pendant `ENDED` — « Appel terminé » et la durée, le vocabulaire de la carte
 * de fin du plein écran —, puis rétrécit vers le bord où elle est posée. Le tout tient dans la tenue de `ENDED`
 * ([CallStatusLabelLaw.ENDED_AUTO_DISMISS_MILLIS]).
 */
object CallReducedEnding {
    /** Le temps de lire « Appel terminé · 01:28 » (iOS `holdSeconds` 0,9). */
    const val HOLD_MILLIS: Long = 900

    /** La résorption vers le bord : la durée du mouvement `Morph` du kit (iOS `MeeshyMotionToken.morph`). */
    const val EXIT_MILLIS: Int = 420

    /** L'échelle où elle se résorbe (iOS `exitScale`). */
    const val EXIT_SCALE: Float = 0.6f

    /**
     * La vignette qu'on voyait quand l'appel s'est terminé garde sa place : seulement si elle se voyait et ne se voit
     * plus, et si la fin ne PROPOSE rien ([proposes]) — une vignette sans bouton tairait « Réessayer » et « Laisser un
     * message » (#25692, le web : `bubbleOwnsEnd`) ; c'est alors l'écran de fin qui se reprend.
     */
    fun keepsFarewell(wasShowing: Boolean, isShowing: Boolean, isEnded: Boolean, proposes: Boolean = false): Boolean =
        isEnded && wasShowing && !isShowing && !proposes

    /** Ce que l'écran de fin propose au-delà de « Fermer » : « Réessayer » ou « Laisser un message » (web `endOffersAction`). */
    fun endProposes(canRetry: Boolean, voicemailOffer: CallVoicemailOffer?): Boolean = canRetry || voicemailOffer != null

    /** Un échec, dont le détail ne tient pas dans une vignette, s'y dit « terminé » (iOS `title(for:)` : `.failed` ⇒ `.remote`). */
    fun motive(reason: CallEndReason?): CallEndMotive =
        CallStatusLabelLaw.motive(reason).let { if (it == CallEndMotive.Failed) CallEndMotive.Remote else it }

    /** Avec les animations réduites, le fondu seul : la durée courte du kit, sans rétrécissement. */
    fun exitMillis(reduceMotion: Boolean): Int = if (reduceMotion) MotionSpecs.REDUCED_FADE_MILLIS else EXIT_MILLIS

    fun exitScale(reduceMotion: Boolean): Float = if (reduceMotion) 1f else EXIT_SCALE

    /** Ce que TalkBack lit : le motif, puis la durée DITE quand l'appel s'était connecté (« motif, 1 minute 28 secondes »). */
    fun spoken(title: String, duration: String?): String = if (duration.isNullOrBlank()) title else "$title, $duration"
}
