package me.meeshy.sdk.call

import me.meeshy.sdk.model.call.SocketIceServer
import javax.inject.Inject
import javax.inject.Singleton

/**
 * Les relais ICE que la sonnerie a remis à l'appelé, gardés jusqu'à ce que l'appel les réclame (#13815) — la jumelle
 * Android de ce qu'iOS tient à sa sonnerie (`CallIncomingRing.startRingingPipeline` → `armTurnCredentialsAfterConfigure`).
 *
 * Deux canaux les apportent avant le décroché : `call:initiated` (socket au premier plan) et le push d'appel (FCM, appli
 * fermée). L'écran d'appel s'ouvre ensuite par une route de navigation, qui ne porte pas des identifiants : cette mémoire
 * du processus fait le passage. Elle sert l'aperçu vidéo derrière la sonnerie (sans relais, un NAT strict le coupe) puis,
 * au décroché, le lien réel quand l'ACK de `call:join` ne dit rien.
 *
 * Bornée : les [CAPACITY] sonneries les plus récentes ; une sonnerie sans relais n'écrase rien. Sûre sous plusieurs fils.
 */
@Singleton
class RingIceServers @Inject constructor() {
    private val held = object : LinkedHashMap<String, List<SocketIceServer>>(CAPACITY, LOAD_FACTOR, true) {
        override fun removeEldestEntry(eldest: MutableMap.MutableEntry<String, List<SocketIceServer>>?): Boolean =
            size > CAPACITY
    }

    /** Garde [servers] pour [callId] ; un jeu vide ou un identifiant blanc ne change rien. */
    fun remember(callId: String, servers: List<SocketIceServer>) {
        if (callId.isBlank() || servers.isEmpty()) return
        synchronized(held) { held[callId] = servers }
    }

    /** Ce que la sonnerie de [callId] a servi, vide si rien. */
    fun servers(callId: String): List<SocketIceServer> {
        if (callId.isBlank()) return emptyList()
        return synchronized(held) { held[callId].orEmpty() }
    }

    private companion object {
        const val CAPACITY = 8
        const val LOAD_FACTOR = 0.75f
    }
}
