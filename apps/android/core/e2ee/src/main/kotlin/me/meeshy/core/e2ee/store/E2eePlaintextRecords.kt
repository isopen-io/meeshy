package me.meeshy.core.e2ee.store

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import me.meeshy.core.e2ee.content.E2eeContent
import me.meeshy.core.e2ee.content.E2eeEnvelopeOrigin
import me.meeshy.core.e2ee.content.E2eeOpening
import me.meeshy.core.e2ee.content.E2eePlaintextReader
import me.meeshy.core.e2ee.content.E2eeSignal
import me.meeshy.core.e2ee.content.E2eeSignalAction
import me.meeshy.core.e2ee.vault.RecordKind
import me.meeshy.core.e2ee.vault.RecordReader
import me.meeshy.core.e2ee.vault.RecordTransaction

/**
 * Ce que l'appareil sait d'un message chiffré : son clair et l'auteur que libsignal a AUTHENTIFIÉ, ou le fait qu'il n'a
 * pas pu l'ouvrir (spec § 4.1 : une ligne « un message n'a pas pu être déchiffré », jamais un repli en clair), qu'il ne
 * sait pas ENCORE le lire, ou que son auteur l'a supprimé pour tous.
 */
public sealed interface E2eePlaintextEntry {
    public data class Readable(val content: E2eeContent, val senderUserId: String) : E2eePlaintextEntry

    public data object Undecryptable : E2eePlaintextEntry

    /**
     * Une version que cet appareil ne lit pas encore (#18980) : son JSON reste au coffre, scellé, avec la place que
     * l'enveloppe lui donnait (conversation, auteur authentifié) ; une version plus récente de l'app le relit à cette place.
     */
    public data class FutureVersion(val version: Long, val json: String, val origin: E2eeEnvelopeOrigin) : E2eePlaintextEntry

    /** Supprimé pour tous par son auteur, que libsignal a authentifié (#18981) : plus aucun clair, la place le dit. */
    public data class DeletedForEveryone(val conversationId: String) : E2eePlaintextEntry
}

@Serializable
private data class PlaintextRecord(
    val state: String,
    val content: E2eeContent? = null,
    val sender: String? = null,
    /** L'instant LOCAL du rangement (#14672) ; absent d'un enregistrement antérieur, tenu pour antérieur à toute borne. */
    val storedAt: Long? = null,
    val version: Long? = null,
    val json: String? = null,
    val senderDevice: Int? = null,
    val conversation: String? = null,
)

/** Le clair local, par identifiant de message, écrit dans la MÊME transaction que le déchiffrement qui l'a produit. */
public object E2eePlaintextRecords {
    private const val READABLE = "readable"
    private const val UNDECRYPTABLE = "undecryptable"
    private const val FUTURE = "future"
    private const val DELETED = "deleted"

    private class Stored(val entry: E2eePlaintextEntry, val conversationId: String?, val storedAt: Long?)

    public fun load(messageId: String, reader: RecordReader): E2eePlaintextEntry? =
        reader.load(RecordKind.PLAINTEXT, messageId)?.let { decode(it).entry }

    public fun save(entry: E2eePlaintextEntry, messageId: String, transaction: RecordTransaction, storedAt: Long = System.currentTimeMillis()) {
        val record = when (entry) {
            is E2eePlaintextEntry.Readable -> PlaintextRecord(READABLE, entry.content, entry.senderUserId, storedAt)
            E2eePlaintextEntry.Undecryptable -> PlaintextRecord(UNDECRYPTABLE, storedAt = storedAt)
            is E2eePlaintextEntry.FutureVersion -> PlaintextRecord(
                FUTURE,
                sender = entry.origin.senderUserId,
                storedAt = storedAt,
                version = entry.version,
                json = entry.json,
                senderDevice = entry.origin.senderDeviceId,
                conversation = entry.origin.conversationId,
            )
            is E2eePlaintextEntry.DeletedForEveryone -> PlaintextRecord(DELETED, storedAt = storedAt, conversation = entry.conversationId)
        }
        transaction.save(RecordKind.PLAINTEXT, messageId, recordJson.encodeToString(PlaintextRecord.serializer(), record).toByteArray())
    }

    /**
     * Les messages rangés pour [conversationId] jusqu'à [storedUpTo], horloge locale contre horloge locale (#14672). Une ligne
     * que le coffre ne relit pas ne bloque pas l'effacement des autres : scellée, elle ne livre rien.
     */
    internal fun storedIn(conversationId: String, storedUpTo: Long, reader: RecordReader): List<String> =
        reader.keys(RecordKind.PLAINTEXT).filter { id ->
            val stored = try {
                reader.load(RecordKind.PLAINTEXT, id)?.let(::decode)
            } catch (_: Exception) {
                null
            }
            stored != null && stored.conversationId == conversationId && (stored.storedAt ?: Long.MIN_VALUE) <= storedUpTo
        }

    private fun decode(raw: ByteArray): Stored {
        val record = recordJson.decodeFromString(PlaintextRecord.serializer(), raw.decodeToString())
        return when (record.state) {
            READABLE -> readable(record)
            FUTURE -> future(record)
            DELETED -> Stored(
                record.conversation?.let { E2eePlaintextEntry.DeletedForEveryone(it) } ?: E2eePlaintextEntry.Undecryptable,
                record.conversation,
                record.storedAt,
            )
            else -> Stored(E2eePlaintextEntry.Undecryptable, record.conversation, record.storedAt)
        }
    }

    private fun readable(record: PlaintextRecord): Stored {
        val content = record.content
        val sender = record.sender
        val entry = if (content != null && sender != null) E2eePlaintextEntry.Readable(content, sender) else E2eePlaintextEntry.Undecryptable
        return Stored(entry, content?.conversationId, record.storedAt)
    }

    /**
     * Une version future se RELIT à chaque lecture (#18980) : le jour où cette app sait lire sa version, le même
     * enregistrement s'ouvre, confronté à la place que l'enveloppe lui avait donnée.
     */
    private fun future(record: PlaintextRecord): Stored {
        val json = record.json
        val sender = record.sender
        val device = record.senderDevice
        val conversation = record.conversation
        val version = record.version
        if (json == null || sender == null || device == null || conversation == null || version == null) {
            return Stored(E2eePlaintextEntry.Undecryptable, conversation, record.storedAt)
        }
        val origin = E2eeEnvelopeOrigin(conversation, sender, device)
        val entry = when (val opening = E2eePlaintextReader.open(json.toByteArray(Charsets.UTF_8), origin)) {
            is E2eeOpening.Message -> E2eePlaintextEntry.Readable(opening.content, sender)
            is E2eeOpening.FutureVersion -> E2eePlaintextEntry.FutureVersion(opening.version, json, origin)
            else -> E2eePlaintextEntry.Undecryptable
        }
        return Stored(entry, conversation, record.storedAt)
    }
}

/** Un signal reçu tel que libsignal l'a AUTHENTIFIÉ : son expéditeur est l'appareil de la session qui l'a chiffré. */
public data class E2eeReceivedSignal(
    /** L'identifiant opaque que la passerelle a donné au signal. */
    val signalId: String,
    val conversationId: String,
    val senderUserId: String,
    val senderDeviceId: Int,
    val signal: E2eeSignal,
    /** L'instant LOCAL du rangement : jamais l'horloge de l'émetteur. */
    val storedAt: Long,
) {
    /** Le message visé, quand l'action en vise un seul. */
    val target: String? get() = when (val action = signal.action) {
        is E2eeSignalAction.Reaction -> action.target
        is E2eeSignalAction.ReadProgress -> action.target
        is E2eeSignalAction.Edit -> action.target
        is E2eeSignalAction.DeleteForEveryone -> action.target
        is E2eeSignalAction.ViewOnceOpened -> action.target
        is E2eeSignalAction.Pin -> action.target
        is E2eeSignalAction.Typing, is E2eeSignalAction.Receipt, is E2eeSignalAction.Unknown -> null
    }
}

/**
 * Les signaux reçus (#13142), rangés avec la conversation de LEUR ENVELOPPE et l'instant local du rangement, pour partir
 * avec elle (#18981) — un signal `edit` porte du texte. Le JSON est gardé tel que libsignal l'a rendu, sans son
 * remplissage, avec l'appareil que libsignal a authentifié ; l'app l'applique puis le règle (#14618).
 */
public object E2eeReceivedSignals {
    @Serializable
    private data class SignalRecord(
        val conversation: String,
        val json: String,
        val storedAt: Long,
        /** L'appareil que libsignal a authentifié ; absent d'un signal rangé avant #14618, qui ne s'applique jamais. */
        val sender: String? = null,
        val senderDevice: Int? = null,
        /** Posé quand l'app l'a appliqué ou écarté : il ne se rejoue plus. */
        val settledAt: Long? = null,
    )

    public fun save(signalId: String, origin: E2eeEnvelopeOrigin, json: String, transaction: RecordTransaction, storedAt: Long) {
        write(signalId, SignalRecord(origin.conversationId, json, storedAt, origin.senderUserId, origin.senderDeviceId), transaction)
    }

    private fun write(signalId: String, record: SignalRecord, transaction: RecordTransaction) {
        transaction.save(RecordKind.SIGNAL_RECEIVED, signalId, recordJson.encodeToString(SignalRecord.serializer(), record).toByteArray())
    }

    /** Une ligne que le coffre ne relit pas, ou d'un format antérieur, ne bloque pas les autres. */
    private fun read(signalId: String, reader: RecordReader): SignalRecord? = try {
        reader.load(RecordKind.SIGNAL_RECEIVED, signalId)?.let { recordJson.decodeFromString(SignalRecord.serializer(), it.decodeToString()) }
    } catch (_: Exception) {
        null
    }

    internal fun pending(reader: RecordReader): List<E2eeReceivedSignal> =
        reader.keys(RecordKind.SIGNAL_RECEIVED).sorted().mapNotNull { id -> read(id, reader)?.takeIf { it.settledAt == null }?.let { received(id, it) } }

    /** Le signal relu par la lecture STRICTE, confronté à l'appareil authentifié ; une version future attend une app plus récente. */
    private fun received(signalId: String, record: SignalRecord): E2eeReceivedSignal? {
        val origin = E2eeEnvelopeOrigin(record.conversation, record.sender ?: return null, record.senderDevice ?: return null)
        val opening = E2eePlaintextReader.open(record.json.toByteArray(Charsets.UTF_8), origin) as? E2eeOpening.Signal ?: return null
        return E2eeReceivedSignal(signalId, record.conversation, origin.senderUserId, origin.senderDeviceId, opening.signal, record.storedAt)
    }

    internal fun settle(signalIds: Collection<String>, nowMillis: Long, settledBefore: Long, transaction: RecordTransaction) {
        signalIds.forEach { id ->
            read(id, transaction)?.takeIf { it.settledAt == null }?.let { write(id, it.copy(settledAt = nowMillis), transaction) }
        }
        transaction.keys(RecordKind.SIGNAL_RECEIVED)
            .filter { id -> read(id, transaction)?.settledAt?.let { it < settledBefore } == true }
            .forEach { transaction.remove(RecordKind.SIGNAL_RECEIVED, it) }
    }

    internal fun storedIn(conversationId: String, storedUpTo: Long, reader: RecordReader): List<String> =
        reader.keys(RecordKind.SIGNAL_RECEIVED).filter { id ->
            val placed = try {
                reader.load(RecordKind.SIGNAL_RECEIVED, id)?.let(::placement)
            } catch (_: Exception) {
                null
            }
            placed != null && placed.first == conversationId && (placed.second ?: Long.MIN_VALUE) <= storedUpTo
        }

    /** La conversation et l'instant du rangement ; un signal rangé avant ce format (son JSON nu) se lit par sa clé `conversationId`. */
    private fun placement(raw: ByteArray): Pair<String, Long?>? {
        val root = recordJson.parseToJsonElement(raw.decodeToString()) as? JsonObject ?: return null
        val wrapped = (root["conversation"] as? JsonPrimitive)?.takeIf { it.isString }?.content
        val legacy = (root["conversationId"] as? JsonPrimitive)?.takeIf { it.isString }?.content
        val storedAt = (root["storedAt"] as? JsonPrimitive)?.takeUnless { it.isString }?.content?.toLongOrNull()
        return (wrapped ?: legacy)?.let { it to storedAt }
    }
}
