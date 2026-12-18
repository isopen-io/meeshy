package me.meeshy.core.e2ee.store

import java.util.UUID
import kotlinx.serialization.Serializable
import me.meeshy.core.e2ee.safety.E2eePeerVerificationRecords
import me.meeshy.core.e2ee.vault.RecordKind
import me.meeshy.core.e2ee.vault.RecordReader
import me.meeshy.core.e2ee.vault.RecordTransaction

/** Ce qui est arrivé à l'identité d'un appareil d'un contact : sa clé REMPLACÉE (#18982), ou un appareil AJOUTÉ (#24342). */
@Serializable
public enum class E2eeIdentityChangeKind { KEY_REPLACED, DEVICE_ADDED }

/** Comment une identité s'apprend : en ouvrant une enveloppe, ou en ouvrant une session vers un appareil servi par l'annuaire. */
public enum class E2eeIdentityLearning { RECEIVING, SENDING }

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
 * Le tout premier appareil d'un contact ne se dit pas (TOFU). Ensuite la liste d'un contact s'arrête en DEUX temps
 * ([settle]), selon la façon dont un appareil s'apprend ([E2eeIdentityLearning]) :
 * - en RÉCEPTION, dès la première enveloppe de lui ouverte ici (le marqueur suit le `saveIdentity` de cette ouverture, dans
 *   la même transaction), à la migration ([migrate]), ou à mon premier envoi accepté : un numéro jamais vu qui m'ÉCRIT se dit ;
 * - à l'ENVOI, seulement à mon premier envoi accepté par la passerelle (Sesame a servi tous ses appareils) ou à la
 *   migration : avant, les appareils que l'annuaire me fait découvrir en lui répondant s'apprennent sans trace.
 * Un contact à deux appareils qui m'écrit le premier depuis un seul ne produit donc rien à ma première réponse ; s'il
 * m'écrit des deux avant ma réponse, une trace (coût assumé). Même règle que `E2EEPeerIdentityRecords` (iOS).
 */
public object E2eeIdentityChanges {
    /** Jamais un compte (24 hexadécimaux) : dit que les contacts connus avant #24342 ont été arrêtés. */
    private const val MIGRATED = "migrated.remoteIdentities"

    private fun key(userId: String, deviceId: Int): String = "$userId.$deviceId"

    /**
     * Une fois par coffre, AVANT que le store range une identité : tout contact dont une identité est déjà au coffre a sa
     * liste arrêtée, en réception comme à l'envoi (une session ne dit pas qui l'a ouverte : on ne sait pas simplement si
     * j'avais déjà envoyé). Sans cela, une conversation commencée avant cette version apprendrait en silence un appareil ajouté.
     */
    internal fun migrate(transaction: RecordTransaction) {
        if (transaction.load(RecordKind.PEER_DEVICES_SETTLED, MIGRATED) != null) return
        transaction.keys(RecordKind.REMOTE_IDENTITY).map { it.substringBeforeLast('.') }
            .forEach { settle(it, E2eeIdentityLearning.SENDING, transaction) }
        transaction.save(RecordKind.PEER_DEVICES_SETTLED, MIGRATED, byteArrayOf(1))
    }

    /**
     * Le store vient de ranger [saved] là où il avait [previous] (rien : un appareil jamais vu). Écrit la trace que cela
     * mérite et rend sa nature. [saysAddedDevice] est faux pour mes propres appareils : ils ont leur approbation.
     * Une clé REMPLACÉE emporte la marque « vérifié » de cet appareil (#12520) : elle ne valait que pour la clé d'avant, et
     * part dans la transaction qui range la nouvelle.
     *
     * Un compte servi dans une autre casse (#18973) ne déguise pas un remplacement en ajout : sans identité sous la clé
     * exacte, celle du même compte et du même numéro, casse ignorée, tient lieu de clé d'avant.
     */
    internal fun observe(
        userId: String,
        deviceId: Int,
        previous: ByteArray?,
        saved: ByteArray,
        saysAddedDevice: Boolean,
        learning: E2eeIdentityLearning,
        nowMillis: Long,
        transaction: RecordTransaction,
    ): E2eeIdentityChangeKind? {
        val known = previous ?: sameDeviceInAnotherCase(userId, deviceId, transaction)
        val kind = when {
            known != null -> E2eeIdentityChangeKind.KEY_REPLACED.takeUnless { known.contentEquals(saved) }
            saysAddedDevice && isSettled(userId, learning, transaction) -> E2eeIdentityChangeKind.DEVICE_ADDED
            else -> null
        } ?: return null
        record(userId, deviceId, kind, nowMillis, transaction)
        if (kind == E2eeIdentityChangeKind.KEY_REPLACED) E2eePeerVerificationRecords.clear(userId, deviceId, transaction)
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

    private fun sameDeviceInAnotherCase(userId: String, deviceId: Int, reader: RecordReader): ByteArray? {
        val exact = key(userId, deviceId)
        return reader.keys(RecordKind.REMOTE_IDENTITY)
            .firstOrNull { it != exact && it.substringAfterLast('.') == deviceId.toString() && isSameAccount(it.substringBeforeLast('.'), userId) }
            ?.let { reader.load(RecordKind.REMOTE_IDENTITY, it) }
    }

    private val SETTLED_FOR_SENDING = byteArrayOf(1)
    private val SETTLED_FOR_RECEIVING = byteArrayOf(2)

    private fun settledKey(userId: String, reader: RecordReader): String? =
        reader.keys(RecordKind.PEER_DEVICES_SETTLED).firstOrNull { isSameAccount(it, userId) }

    /**
     * La liste des appareils de [userId] est-elle arrêtée pour cette façon d'apprendre ? Arrêtée à l'envoi, elle l'est
     * aussi en réception ; un marqueur qui ne se relit pas vaut le moins : arrêtée en réception seulement.
     */
    public fun isSettled(userId: String, learning: E2eeIdentityLearning, reader: RecordReader): Boolean {
        val marker = settledKey(userId, reader)?.let { reader.load(RecordKind.PEER_DEVICES_SETTLED, it) } ?: return false
        return learning == E2eeIdentityLearning.RECEIVING || marker.contentEquals(SETTLED_FOR_SENDING)
    }

    /**
     * [E2eeIdentityLearning.RECEIVING] : une enveloppe de [userId] vient de s'ouvrir. [E2eeIdentityLearning.SENDING] : un
     * envoi vers lui vient d'être accepté. Le marqueur ne redescend jamais de l'envoi à la réception.
     */
    public fun settle(userId: String, learning: E2eeIdentityLearning, transaction: RecordTransaction) {
        if (isSettled(userId, learning, transaction)) return
        val value = if (learning == E2eeIdentityLearning.SENDING) SETTLED_FOR_SENDING else SETTLED_FOR_RECEIVING
        transaction.save(RecordKind.PEER_DEVICES_SETTLED, settledKey(userId, transaction) ?: userId, value)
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
