package me.meeshy.core.e2ee.signal

import me.meeshy.core.e2ee.content.E2eeSignalAction
import me.meeshy.core.e2ee.safety.E2eePeerVerificationRecords
import me.meeshy.core.e2ee.store.E2eeEnrollmentRecords
import me.meeshy.core.e2ee.store.E2eeForeignVaultException
import me.meeshy.core.e2ee.store.E2eePlaintextEntry
import me.meeshy.core.e2ee.store.E2eePlaintextRecords
import me.meeshy.core.e2ee.store.E2eeReceivedSignal
import me.meeshy.core.e2ee.store.E2eeReceivedSignals
import me.meeshy.core.e2ee.store.isSameAccount
import me.meeshy.core.e2ee.vault.RecordReader
import me.meeshy.core.e2ee.vault.RecordVault
import me.meeshy.sdk.model.EndToEndDeletionProof

/**
 * La boîte des signaux reçus (#13142), miroir de `E2EESignalInbox` (iOS). Un signal y est rangé DANS la transaction de son
 * déchiffrement ; l'app l'applique puis le RÈGLE. Réglé, il reste connu le temps qu'une copie de la même enveloppe ne le
 * rejoue pas, puis il s'efface. Servie au seul compte [owner].
 */
public class E2eeSignalInbox(private val vault: RecordVault, private val owner: String) {

    /** Les signaux non réglés, dans l'ordre de la passerelle (identifiants croissants). */
    public fun pending(): List<E2eeReceivedSignal> = vault.read { reader ->
        if (serves(reader)) E2eeReceivedSignals.pending(reader) else emptyList()
    }

    public fun settle(signalIds: Collection<String>, nowMillis: Long) {
        vault.write { transaction ->
            if (!serves(transaction)) throw E2eeForeignVaultException()
            E2eeReceivedSignals.settle(signalIds, nowMillis, settledBefore = nowMillis - SETTLED_RETENTION_MILLIS, transaction)
        }
    }

    /**
     * Le SEUL site où une suppression pour tous efface un clair (#24493) : l'ouverture de l'enveloppe ne l'applique plus.
     * L'auteur se relit DANS la transaction ; un message que son expéditeur n'a pas écrit ne s'efface jamais. Le clair ne
     * quitte le coffre que si l'appareil du signal est prouvé ([EndToEndDeletionProof]) : celui qui a écrit ce clair, un
     * appareil dont j'ai comparé le numéro de sécurité, ou l'un des miens.
     *
     * Rend `false` quand le clair est RETENU : la bulle se masque, le coffre garde tout.
     */
    public fun eraseDeleted(received: E2eeReceivedSignal, nowMillis: Long): Boolean {
        val target = (received.signal.action as? E2eeSignalAction.DeleteForEveryone)?.target ?: return true
        return vault.write { transaction ->
            if (!serves(transaction)) throw E2eeForeignVaultException()
            val entry = E2eePlaintextRecords.load(target, transaction) as? E2eePlaintextEntry.Readable ?: return@write true
            val authored = isSameAccount(entry.senderUserId, received.senderUserId) && entry.content.conversationId == received.conversationId
            if (!authored) return@write true
            val proven = EndToEndDeletionProof.erasesPlaintext(
                fromOwnAccount = isSameAccount(received.senderUserId, owner),
                authorDeviceId = entry.content.authorDeviceId,
                signalDeviceId = received.senderDeviceId,
                signalDeviceVerified = isVerified(received.senderUserId, received.senderDeviceId, transaction),
            )
            if (proven) E2eePlaintextRecords.save(E2eePlaintextEntry.DeletedForEveryone(received.conversationId), target, transaction, nowMillis)
            proven
        }
    }

    /** La marque « vérifié » ne vaut que pour la clé que le coffre tient aujourd'hui pour cet appareil, sous toutes ses casses. */
    private fun isVerified(userId: String, deviceId: Int, reader: RecordReader): Boolean {
        val known = E2eePeerVerificationRecords.devices(userId, reader).filter { it.deviceId == deviceId }
        return known.isNotEmpty() && known.all { E2eePeerVerificationRecords.verifiedAt(userId, it, reader) != null }
    }

    private fun serves(reader: RecordReader): Boolean = E2eeEnrollmentRecords.load(reader)?.isMe(owner) == true

    public companion object {
        /** La rétention des enveloppes de la passerelle (30 jours) plus une semaine de marge d'horloge, comme iOS. */
        public const val SETTLED_RETENTION_MILLIS: Long = 37L * 86_400_000L
    }
}
