package me.meeshy.core.e2ee.signal

import kotlinx.serialization.Serializable
import me.meeshy.core.e2ee.store.E2eeEnrollmentRecords
import me.meeshy.core.e2ee.store.E2eeForeignVaultException
import me.meeshy.core.e2ee.store.recordJson
import me.meeshy.core.e2ee.vault.RecordKind
import me.meeshy.core.e2ee.vault.RecordReader
import me.meeshy.core.e2ee.vault.RecordVault

/** Une suppression pour tous DEMANDÉE ici, dont le signal chiffré n'a pas encore été accepté par la passerelle. */
@Serializable
public data class E2eeDeletionIntent(
    /** L'identifiant SERVEUR du message visé : c'est lui que le signal nomme. */
    val messageId: String,
    val conversationId: String,
    val peerUserId: String,
    /** L'instant LOCAL de la demande : il borne la reprise, jamais l'horloge d'un autre. */
    val requestedAt: Long,
)

/**
 * **Les suppressions pour tous en cours** (#24343). L'intention s'écrit au coffre AVANT que la bulle soit masquée ; l'app
 * tuée entre le masquage et l'envoi la relit au lancement et rejoue le signal. Sans elle, ma bulle restait masquée chez
 * moi et lisible chez le correspondant. Rien n'en part au serveur : un identifiant, une conversation, un correspondant,
 * scellés avec le reste du coffre. Servie au seul compte [owner].
 */
public class E2eeDeletionIntents(private val vault: RecordVault, private val owner: String) {

    /** Les intentions en cours, la plus ancienne d'abord ; une ligne que le coffre ne relit pas ne bloque pas les autres. */
    public fun pending(): List<E2eeDeletionIntent> = vault.read { reader ->
        if (serves(reader)) reader.keys(RecordKind.PENDING_DELETION).mapNotNull { read(it, reader) }.sortedBy { it.requestedAt } else emptyList()
    }

    public fun remember(intent: E2eeDeletionIntent) {
        vault.write { transaction ->
            if (!serves(transaction)) throw E2eeForeignVaultException()
            val encoded = recordJson.encodeToString(E2eeDeletionIntent.serializer(), intent)
            transaction.save(RecordKind.PENDING_DELETION, intent.messageId, encoded.toByteArray())
        }
    }

    public fun forget(messageId: String) {
        vault.write { transaction ->
            if (!serves(transaction)) throw E2eeForeignVaultException()
            transaction.remove(RecordKind.PENDING_DELETION, messageId)
        }
    }

    private fun read(messageId: String, reader: RecordReader): E2eeDeletionIntent? = try {
        reader.load(RecordKind.PENDING_DELETION, messageId)
            ?.let { recordJson.decodeFromString(E2eeDeletionIntent.serializer(), it.decodeToString()) }
            ?.takeIf { it.messageId == messageId }
    } catch (_: Exception) {
        null
    }

    private fun serves(reader: RecordReader): Boolean = E2eeEnrollmentRecords.load(reader)?.isMe(owner) == true
}
