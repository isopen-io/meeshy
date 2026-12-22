package me.meeshy.sdk.model.call

import me.meeshy.sdk.model.ongoing.OngoingCallPhase

/**
 * **L'appel de CET appareil, tel que les surfaces qui annoncent un appel en cours le lisent** (#24244).
 * Miroir de `ActiveCallIdentity` (iOS, #24185) : la ligne de liste et la bulle du fil comparent leur
 * conversation ou leur `callId` à cette identité, sans observer l'appel elles-mêmes.
 */
data class ActiveCallIdentity(
    val callId: String?,
    val conversationId: String?,
    val phase: OngoingCallPhase,
) {

    /** Ce que l'appareil est, face à un appel qu'une surface annonce. */
    enum class Presence {
        /** L'appareil n'y est pas : la surface propose de le rejoindre. */
        NotIn,

        /** L'appareil y est : la surface le dit, et le geste ramène l'écran d'appel. */
        InTheCall,

        /** L'appareil sonne pour cet appel : le bandeau porte la réponse, la surface ne propose rien. */
        RingingHere,

        /** L'appel vient de finir ici : la liste garde encore l'appel en cours du serveur, le proposer serait faux. */
        EndedHere,
        ;

        /** La ligne de liste montre sa pastille ni pendant la sonnerie, ni juste après la fin. */
        val showsListChip: Boolean get() = this == InTheCall || this == NotIn
    }

    fun presenceInCall(callId: String): Presence = presence(matches = this.callId == callId)

    fun presenceInConversation(conversationId: String): Presence = presence(matches = this.conversationId == conversationId)

    private fun presence(matches: Boolean): Presence = when {
        !matches -> Presence.NotIn
        phase == OngoingCallPhase.Ended -> Presence.EndedHere
        phase == OngoingCallPhase.Idle -> Presence.NotIn
        phase == OngoingCallPhase.RingingIncoming -> Presence.RingingHere
        else -> Presence.InTheCall
    }

    companion object {
        val NONE = ActiveCallIdentity(callId = null, conversationId = null, phase = OngoingCallPhase.Idle)
    }
}
