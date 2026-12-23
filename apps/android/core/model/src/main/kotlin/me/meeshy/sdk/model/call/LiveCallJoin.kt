package me.meeshy.sdk.model.call

/** Ce que la passerelle a répondu à la sonde de l'appel d'une conversation (`GET /conversations/:id/active-call`, #25892). */
sealed interface ActiveCallProbe {
    /** Un appel est actif dans la conversation. */
    data class Live(val session: ActiveCallSession) : ActiveCallProbe

    /** La passerelle a répondu : aucun appel actif (`data` nul). */
    data object Ended : ActiveCallProbe

    /** La sonde n'a pas répondu (réseau, `success = false`) : rien n'est su de l'appel. */
    data object Unreachable : ActiveCallProbe
}

/** Ce que « Rejoindre » fait d'une sonde (#25892). */
enum class LiveCallJoinVerdict {
    /** L'appel que la surface annonce est toujours actif : l'écran d'appel s'ouvre. */
    JOIN,

    /** Plus d'appel, ou un autre : « L'appel est terminé », aucun écran ne s'ouvre. */
    ENDED,

    /** La sonde n'a pas répondu : « Impossible de rejoindre l'appel », aucun écran ne s'ouvre. */
    FAILED,
}

/**
 * **« Rejoindre » relit l'appel actif AVANT d'ouvrir quoi que ce soit** (#25892) : les branches serveur d'iOS
 * `LiveCallJoiner.join` (3 et 4, plus son `catch`). Seul l'appel que la surface annonce, servi pour SA conversation,
 * ouvre l'écran. Les branches 1 et 2 (l'appareil est déjà dans l'appel, ou y sonne) se jugent en amont, sans réseau,
 * par [ActiveCallIdentity.Presence] : la ligne de liste ramène l'écran d'appel ou cache sa pastille, le fil retire sa
 * pastille « Rejoindre » — aucune de ces surfaces n'arrive ici dans ces deux cas.
 */
object LiveCallJoin {
    fun verdict(callId: String, conversationId: String, probe: ActiveCallProbe): LiveCallJoinVerdict = when (probe) {
        is ActiveCallProbe.Live ->
            if (probe.session.id == callId && probe.session.conversationId == conversationId) {
                LiveCallJoinVerdict.JOIN
            } else {
                LiveCallJoinVerdict.ENDED
            }
        ActiveCallProbe.Ended -> LiveCallJoinVerdict.ENDED
        ActiveCallProbe.Unreachable -> LiveCallJoinVerdict.FAILED
    }
}
