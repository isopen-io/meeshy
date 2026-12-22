package me.meeshy.app.navigation

import me.meeshy.sdk.call.ActiveCallProbe

/** Ce que « Rejoindre » fait d'une sonde (#25892). */
enum class RejoinOutcome { JOIN, ENDED, FAILED }

/**
 * « Rejoindre » relit l'appel actif de la conversation AVANT d'ouvrir quoi que ce soit (iOS `LiveCallJoiner.join`) : seul
 * l'appel que la ligne annonce ouvre l'écran ; un appel fini ou un autre appel dit « L'appel est terminé », une sonde qui
 * n'a pas répondu dit « Impossible de rejoindre l'appel » — aucun écran de sonnerie pour un appel qui n'existe plus.
 */
class RejoinCallGate(private val probe: suspend (conversationId: String) -> ActiveCallProbe) {

    suspend fun resolve(callId: String, conversationId: String): RejoinOutcome =
        when (val answer = probe(conversationId)) {
            is ActiveCallProbe.Live ->
                if (answer.session.id == callId) RejoinOutcome.JOIN else RejoinOutcome.ENDED
            ActiveCallProbe.Ended -> RejoinOutcome.ENDED
            ActiveCallProbe.Unreachable -> RejoinOutcome.FAILED
        }
}
