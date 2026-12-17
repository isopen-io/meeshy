package me.meeshy.core.e2ee.store

import java.util.UUID
import kotlinx.serialization.Serializable
import me.meeshy.core.e2ee.vault.RecordKind
import me.meeshy.core.e2ee.vault.RecordReader
import me.meeshy.core.e2ee.vault.RecordTransaction

/** La clé de sécurité d'un appareil d'un contact a été remplacée, à cette heure LOCALE. [id] distingue deux changements. */
@Serializable
public data class E2eeIdentityChange(val deviceId: Int, val changedAt: Long, val id: String)

/**
 * Les changements de clé que l'utilisateur n'a pas encore lus (#18982) : écrits dans la transaction même où libsignal
 * remplace la clé, ils partent avec elle ou pas du tout. Ils ne disent que la clé REMPLACÉE d'un appareil déjà connu : un
 * appareil ajouté sous un autre numéro ne laisse pas de trace ici (risque résiduel de la spec, #24342).
 */
public object E2eeIdentityChanges {
    private fun key(userId: String, deviceId: Int): String = "$userId.$deviceId"

    internal fun record(userId: String, deviceId: Int, nowMillis: Long, transaction: RecordTransaction) {
        val change = E2eeIdentityChange(deviceId, nowMillis, UUID.randomUUID().toString())
        transaction.save(
            RecordKind.REMOTE_IDENTITY_CHANGE,
            key(userId, deviceId),
            recordJson.encodeToString(E2eeIdentityChange.serializer(), change).toByteArray(),
        )
    }

    /** Les changements non lus des appareils de [userId]. */
    public fun of(userId: String, reader: RecordReader): List<E2eeIdentityChange> =
        keysOf(userId, reader).mapNotNull { load(it, reader) }.sortedBy { it.changedAt }

    /** L'utilisateur a lu ces changements ([ids], ceux qui étaient affichés) ; un changement survenu depuis reste à lire. */
    public fun acknowledge(userId: String, ids: Set<String>, transaction: RecordTransaction) {
        keysOf(userId, transaction).filter { load(it, transaction)?.id in ids }
            .forEach { transaction.remove(RecordKind.REMOTE_IDENTITY_CHANGE, it) }
    }

    private fun keysOf(userId: String, reader: RecordReader): List<String> =
        reader.keys(RecordKind.REMOTE_IDENTITY_CHANGE).filter { isSameAccount(it.substringBeforeLast('.'), userId) }

    /** Une trace qui ne se relit pas reste NON LUE : elle ne se tait pas et ne fait pas taire les autres. */
    private fun load(key: String, reader: RecordReader): E2eeIdentityChange? = try {
        reader.load(RecordKind.REMOTE_IDENTITY_CHANGE, key)?.let { recordJson.decodeFromString(E2eeIdentityChange.serializer(), it.decodeToString()) }
    } catch (_: Exception) {
        E2eeIdentityChange(key.substringAfterLast('.').toIntOrNull() ?: 0, changedAt = 0L, id = "unreadable:$key")
    }
}
