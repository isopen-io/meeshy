package me.meeshy.sdk.model.socket

import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.transformLatest
import kotlinx.coroutines.withTimeoutOrNull

/**
 * **Un retour au premier plan ne rattrape qu'UNE fois** (#26647).
 *
 * Passé 5 s d'arrière-plan la socket est suspendue : le retour déclenchait une passe pour le premier plan, puis une
 * seconde pour la reconnexion, qui ne peut pas rejoindre la première (#18927 : un rattrapage part APRÈS la reconnexion).
 * Quand la reconnexion est attendue, elle seule rattrape. Si elle n'est pas là après [graceMillis], le retour passe par
 * REST : [uncovered] n'émet que ces retours-là, et émet aussitôt quand la socket est restée ouverte ou n'a jamais existé.
 *
 * Seules les RELECTURES attendent ici ; les envois en attente partent par leur propre crochet, sans passer par ce délai.
 */
public class ForegroundCatchUps(
    entered: Flow<Unit>,
    private val link: StateFlow<SocketLinkState>,
    private val graceMillis: Long = GRACE_MILLIS,
) {
    @OptIn(ExperimentalCoroutinesApi::class)
    public val uncovered: Flow<Unit> = entered.transformLatest { if (!reconnectionCovers()) emit(Unit) }

    private suspend fun reconnectionCovers(): Boolean {
        val onReturn = link.value
        if (onReturn.isConnected || !onReturn.hadPreviousConnection) return false
        return withTimeoutOrNull(graceMillis) { link.first { it.isConnected } } != null
    }

    public companion object {
        public const val GRACE_MILLIS: Long = 2_000L
    }
}
