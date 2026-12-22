package me.meeshy.sdk.model.reading.focal

import me.meeshy.sdk.model.call.ActiveCallIdentity
import me.meeshy.sdk.model.call.ActiveCallIdentity.Presence

/**
 * **Ce que la bulle d'un appel EN COURS dit sous son titre, selon que l'appareil y est ou non** (#24244).
 * Miroir de `CallNoticePresentation.liveSubtitle` (iOS) : « Toucher pour rejoindre » n'est vrai que pour
 * un appareil qui n'est pas dans l'appel.
 */
enum class FocalCallLivePrompt {
    /** « Toucher pour rejoindre » : l'appareil n'y est pas. */
    JoinHint,

    /** « Vous êtes dans l'appel » : l'appareil y est, le geste ramène l'écran d'appel. */
    InTheCall,

    /** « Sonnerie… » : l'appareil sonne, le bandeau porte la réponse. */
    RingingHere,

    /** Rien : l'appel vient de finir ici. */
    None,
    ;

    /** Le geste de la bulle ramène l'écran d'appel au lieu de rejoindre. */
    val returnsToCall: Boolean get() = this == InTheCall

    /** Le geste de la bulle ne fait rien : l'appareil sonne pour cet appel, le bandeau entrant porte la réponse (iOS `LiveCallJoiner`, branche 2). */
    val ignoresGesture: Boolean get() = this == RingingHere

    companion object {
        /** Seule une bulle EN COURS qui nomme son appel se compare à l'appel de l'appareil ; toute autre propose de rejoindre. */
        fun of(callId: String?, isLive: Boolean, identity: ActiveCallIdentity): FocalCallLivePrompt =
            of(callId?.takeIf { isLive && it.isNotBlank() }?.let(identity::presenceInCall) ?: Presence.NotIn)

        fun of(presence: Presence): FocalCallLivePrompt = when (presence) {
            Presence.NotIn -> JoinHint
            Presence.InTheCall -> InTheCall
            Presence.RingingHere -> RingingHere
            Presence.EndedHere -> None
        }
    }
}
