package me.meeshy.app.calls

import javax.inject.Inject
import javax.inject.Singleton

/**
 * **Le geste « Rejoindre » sur un appel en cours** (#26715) : la liste et le fil le déclarent, l'écran d'appel le prend
 * une fois, et son `call:join` porte alors `takeOver` — la passerelle ne reprend l'appel à un autre appareil du compte
 * que sur cette preuve. Tenu par le processus et jamais dans la route : une pile restaurée, la sonnerie, le retour de
 * socket ou la reprise au lancement ne portent aucun geste.
 */
@Singleton
class CallTakeOverLedger @Inject constructor() {
    @Volatile
    private var declared: String? = null

    fun declare(callId: String) {
        declared = callId
    }

    /** Vrai une seule fois, pour l'appel déclaré ; prendre un autre appel oublie le geste. */
    fun consume(callId: String): Boolean {
        val due = callId.isNotEmpty() && callId == declared
        declared = null
        return due
    }
}
