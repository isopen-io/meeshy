package me.meeshy.sdk.e2ee.libsignal

import me.meeshy.core.e2ee.content.E2eeSignalAction
import me.meeshy.core.e2ee.store.E2eePlaintextEntry
import me.meeshy.core.e2ee.store.E2eeReceivedSignal
import me.meeshy.core.e2ee.wire.E2eeSignalReceipt

/**
 * Les SIGNAUX chiffrés d'une conversation e2ee (#13142, #14618) vus par l'app : les envoyer par la route unique, relire ceux
 * que la boîte a gardés, les régler une fois appliqués. Miroir de `EndToEndSignalingProviding` (iOS).
 */
public interface EndToEndSignaling {
    public suspend fun send(userId: String, conversationId: String, peerUserId: String, action: E2eeSignalAction): E2eeSignalReceipt

    /** Les signaux reçus et non réglés ; rien si le coffre n'est pas celui de [userId]. */
    public suspend fun pending(userId: String): List<E2eeReceivedSignal>

    public suspend fun settle(userId: String, signalIds: Collection<String>)

    /**
     * Une suppression pour tous authentifiée retire le clair de son message, même arrivé après elle. `false` : le clair est
     * RETENU au coffre, l'appareil du signal n'étant ni celui qui l'a écrit ni un appareil vérifié (#24493).
     */
    public suspend fun eraseDeleted(userId: String, signal: E2eeReceivedSignal): Boolean

    /** Ma suppression pour tous, acceptée : le coffre le retient, la passerelle qui sert encore l'enveloppe n'en sait rien. */
    public suspend fun rememberDeleted(userId: String, conversationId: String, messageId: String)

    public suspend fun plaintexts(userId: String, messageIds: Collection<String>): Map<String, E2eePlaintextEntry>
}
