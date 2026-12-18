package me.meeshy.core.e2ee.store

import java.util.UUID
import kotlinx.serialization.Serializable
import me.meeshy.core.e2ee.vault.RecordKind
import me.meeshy.core.e2ee.vault.RecordReader
import me.meeshy.core.e2ee.vault.RecordTransaction

/** Ce qui est arrivé à l'identité d'un appareil d'un contact : sa clé REMPLACÉE (#18982), ou un appareil AJOUTÉ (#24342). */
@Serializable
public enum class E2eeIdentityChangeKind { KEY_REPLACED, DEVICE_ADDED }

/**
 * Un événement d'identité d'un appareil d'un contact, à cette heure LOCALE. [id] distingue deux événements. Une trace
 * écrite avant #24342 n'a pas de [kind] : c'est une clé remplacée, la seule nature qui existait.
 */
@Serializable
public data class E2eeIdentityChange(
    val deviceId: Int,
    val changedAt: Long,
    val id: String,
    val kind: E2eeIdentityChangeKind = E2eeIdentityChangeKind.KEY_REPLACED,
)

/**
 * Les événements d'identité que l'utilisateur n'a pas encore lus : écrits dans la transaction même où libsignal range la
 * clé, ils partent avec elle ou pas du tout. Deux natures : la clé REMPLACÉE d'un appareil déjà connu (#18982), et un
 * appareil AJOUTÉ sous un numéro jamais vu chez un contact déjà connu (#24342). Modèle de menace : un serveur compromis
 * qui présente sa paire comme celle du contact, sous un numéro existant ou sous un numéro de plus.
 *
 * Le tout premier appareil d'un contact ne se dit pas (TOFU), ni ceux qu'il avait déjà quand l'échange a commencé : la
 * liste d'un contact est « arrêtée » ([settle]) quand un premier envoi vers lui a été accepté par la passerelle (Sesame
 * les a tous servis). Avant, ses appareils s'apprennent un à un sans rien signaler ; après, tout numéro jamais vu se dit,
 * en réception comme à l'envoi. Même règle que `E2EEPeerIdentityRecords` (iOS).
 */
public object E2eeIdentityChanges {
    private fun key(userId: String, deviceId: Int): String = "$userId.$deviceId"

    /**
     * Le store vient de ranger [saved] là où il avait [previous] (rien : un appareil jamais vu). Écrit la trace que cela
     * mérite et rend sa nature. [saysAddedDevice] est faux pour mes propres appareils : ils ont leur approbation.
     */
    internal fun observe(
        userId: String,
        deviceId: Int,
        previous: ByteArray?,
        saved: ByteArray,
        saysAddedDevice: Boolean,
        nowMillis: Long,
        transaction: RecordTransaction,
    ): E2eeIdentityChangeKind? {
        val kind = when {
            previous != null -> E2eeIdentityChangeKind.KEY_REPLACED.takeUnless { previous.contentEquals(saved) }
            saysAddedDevice && isSettled(userId, transaction) -> E2eeIdentityChangeKind.DEVICE_ADDED
            else -> null
        } ?: return null
        record(userId, deviceId, kind, nowMillis, transaction)
        return kind
    }

    /** Un appareil ajouté ne recouvre jamais une trace non lue du même appareil : la plus grave reste dite. */
    private fun record(userId: String, deviceId: Int, kind: E2eeIdentityChangeKind, nowMillis: Long, transaction: RecordTransaction) {
        val unread = transaction.load(RecordKind.REMOTE_IDENTITY_CHANGE, key(userId, deviceId)) != null
        if (unread && kind == E2eeIdentityChangeKind.DEVICE_ADDED) return
        val change = E2eeIdentityChange(deviceId, nowMillis, UUID.randomUUID().toString(), kind)
        transaction.save(
            RecordKind.REMOTE_IDENTITY_CHANGE,
            key(userId, deviceId),
            recordJson.encodeToString(E2eeIdentityChange.serializer(), change).toByteArray(),
        )
    }

    /** La liste des appareils de [userId] est-elle arrêtée — un envoi vers lui a-t-il déjà été accepté ? */
    public fun isSettled(userId: String, reader: RecordReader): Boolean =
        reader.keys(RecordKind.PEER_DEVICES_SETTLED).any { isSameAccount(it, userId) }

    /** Un envoi vers [userId] vient d'être accepté : tout appareil que l'annuaire lui ajoutera désormais se dira. */
    public fun settle(userId: String, transaction: RecordTransaction) {
        if (!isSettled(userId, transaction)) transaction.save(RecordKind.PEER_DEVICES_SETTLED, userId, byteArrayOf(1))
    }

    /** Les événements non lus des appareils de [userId]. */
    public fun of(userId: String, reader: RecordReader): List<E2eeIdentityChange> =
        keysOf(userId, reader).mapNotNull { load(it, reader) }.sortedBy { it.changedAt }

    /** L'utilisateur a lu ces événements ([ids], ceux qui étaient affichés) ; un événement survenu depuis reste à lire. */
    public fun acknowledge(userId: String, ids: Set<String>, transaction: RecordTransaction) {
        keysOf(userId, transaction).filter { load(it, transaction)?.id in ids }
            .forEach { transaction.remove(RecordKind.REMOTE_IDENTITY_CHANGE, it) }
    }

    private fun keysOf(userId: String, reader: RecordReader): List<String> =
        reader.keys(RecordKind.REMOTE_IDENTITY_CHANGE).filter { isSameAccount(it.substringBeforeLast('.'), userId) }

    /** Une trace qui ne se relit pas reste NON LUE, sous la nature la plus grave : elle ne se tait pas et ne fait pas taire les autres. */
    private fun load(key: String, reader: RecordReader): E2eeIdentityChange? = try {
        reader.load(RecordKind.REMOTE_IDENTITY_CHANGE, key)?.let { recordJson.decodeFromString(E2eeIdentityChange.serializer(), it.decodeToString()) }
    } catch (_: Exception) {
        E2eeIdentityChange(key.substringAfterLast('.').toIntOrNull() ?: 0, changedAt = 0L, id = "unreadable:$key")
    }
}
