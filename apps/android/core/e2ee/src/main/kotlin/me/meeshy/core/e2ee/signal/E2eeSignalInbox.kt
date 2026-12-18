package me.meeshy.core.e2ee.signal

import me.meeshy.core.e2ee.content.E2eeSignalAction
import me.meeshy.core.e2ee.store.E2eeEnrollmentRecords
import me.meeshy.core.e2ee.store.E2eeForeignVaultException
import me.meeshy.core.e2ee.store.E2eePlaintextEntry
import me.meeshy.core.e2ee.store.E2eePlaintextRecords
import me.meeshy.core.e2ee.store.E2eeReceivedSignal
import me.meeshy.core.e2ee.store.E2eeReceivedSignals
import me.meeshy.core.e2ee.store.isSameAccount
import me.meeshy.core.e2ee.vault.RecordReader
import me.meeshy.core.e2ee.vault.RecordVault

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
     * Une suppression pour tous qui a DEVANCÉ son message : le clair arrivé depuis quitte le coffre, sa pierre tombale le dit.
     * L'auteur se relit DANS la transaction ; un message que son expéditeur n'a pas écrit ne s'efface jamais.
     */
    public fun eraseDeleted(received: E2eeReceivedSignal, nowMillis: Long) {
        val target = (received.signal.action as? E2eeSignalAction.DeleteForEveryone)?.target ?: return
        vault.write { transaction ->
            if (!serves(transaction)) throw E2eeForeignVaultException()
            val entry = E2eePlaintextRecords.load(target, transaction) as? E2eePlaintextEntry.Readable ?: return@write
            val authored = isSameAccount(entry.senderUserId, received.senderUserId) && entry.content.conversationId == received.conversationId
            if (authored) E2eePlaintextRecords.save(E2eePlaintextEntry.DeletedForEveryone(received.conversationId), target, transaction, nowMillis)
        }
    }

    private fun serves(reader: RecordReader): Boolean = E2eeEnrollmentRecords.load(reader)?.isMe(owner) == true

    public companion object {
        /** La rétention des enveloppes de la passerelle (30 jours) plus une semaine de marge d'horloge, comme iOS. */
        public const val SETTLED_RETENTION_MILLIS: Long = 37L * 86_400_000L
    }
}
