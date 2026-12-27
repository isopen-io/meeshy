package me.meeshy.sdk.model.call

import me.meeshy.sdk.model.ApiConversation

/** Ce que la LIGNE d'une conversation dit de son appel en cours ; [isKnown] faux = aucune ligne au cache (push, lien). */
public data class ActiveCallRow(val isKnown: Boolean, val callId: String?) {
    public companion object {
        public fun of(conversation: ApiConversation?): ActiveCallRow =
            ActiveCallRow(isKnown = conversation != null, callId = conversation?.activeCall?.id?.takeIf { it.isNotBlank() })
    }
}

public enum class ActiveCallStep {
    /** Demander l'appel à la passerelle (`GET /conversations/:id/active-call`). */
    ASK,

    /** L'appel affiché est fini : l'en-tête le retire, sans requête. */
    CLEAR,

    /** Rien à faire. */
    KEEP,
}

/**
 * Quand un fil ouvert demande-t-il son appel en cours (#26649) ? La passerelle le sert sur la ligne de liste et
 * `conversation:updated` le tient à jour : la sonde ne part que si la ligne ANNONCE un appel (elle en lit les
 * participants, et corrige une ligne restée sur un appel fini) ou si la ligne ne peut pas répondre (absente du cache, ou
 * socket fermée : ce qui a commencé depuis ne lui est pas parvenu).
 */
public object ActiveCallRowLaw {
    /** [previous] nul = l'ouverture du fil ; ensuite, chaque changement de la ligne. */
    public fun onRow(previous: ActiveCallRow?, current: ActiveCallRow, isRealtimeConnected: Boolean): ActiveCallStep = when {
        current.callId != null -> if (previous?.callId == current.callId) ActiveCallStep.KEEP else ActiveCallStep.ASK
        previous == null -> if (current.isKnown && isRealtimeConnected) ActiveCallStep.KEEP else ActiveCallStep.ASK
        previous.callId != null -> ActiveCallStep.CLEAR
        else -> ActiveCallStep.KEEP
    }

    /**
     * L'écran revient au premier plan. Le premier passage est celui de l'ouverture, déjà servie ; ensuite la sonde ne sert
     * que socket fermée, ou pour un appel connu, dont les participants ont pu partir.
     */
    public fun onResume(isOpening: Boolean, isCallKnown: Boolean, isRealtimeConnected: Boolean): ActiveCallStep =
        if (!isOpening && (isCallKnown || !isRealtimeConnected)) ActiveCallStep.ASK else ActiveCallStep.KEEP
}
