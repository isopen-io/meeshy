package me.meeshy.app.calls

import javax.inject.Inject
import javax.inject.Singleton

/**
 * #24381 — la porte du micro de l'écran d'appel ([CallPermissionGate.microphone] : l'explication, la boîte système, la
 * carte « Ouvrir les Réglages »), prêtée à ceux qui n'ont pas d'écran. « Transcrire » dans la plaque l'ouvre comme
 * iOS ouvre la demande système de la reconnaissance vocale : sans elle, la réponse n'aurait rien ouvert.
 *
 * L'écran la prête en se composant et la reprend en partant ; un écran qui part après l'arrivée du suivant ne reprend
 * pas la porte de celui-ci. Sans écran, la porte reste fermée et rien n'est demandé.
 */
@Singleton
class CallMicrophoneDoor @Inject constructor() {
    @Volatile
    private var host: (suspend () -> Boolean)? = null

    /** Prête [ask] ; la fonction rendue reprend la porte, si elle est encore celle-ci. */
    fun lend(ask: suspend () -> Boolean): () -> Unit {
        host = ask
        return { if (host === ask) host = null }
    }

    /** `true` quand le micro est accordé au sortir de la porte ; `false` sans écran pour la tenir. */
    suspend fun open(): Boolean = host?.invoke() ?: false
}
