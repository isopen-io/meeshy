package me.meeshy.core.e2ee.safety

import kotlinx.serialization.Serializable
import me.meeshy.core.e2ee.device.E2eeEnrolledDevice
import me.meeshy.core.e2ee.linking.E2eeFingerprint
import me.meeshy.core.e2ee.store.E2eeEnrollmentRecords
import me.meeshy.core.e2ee.store.E2eeForeignVaultException
import me.meeshy.core.e2ee.store.base64
import me.meeshy.core.e2ee.store.isSameAccount
import me.meeshy.core.e2ee.store.recordJson
import me.meeshy.core.e2ee.store.unbase64
import me.meeshy.core.e2ee.vault.RecordKind
import me.meeshy.core.e2ee.vault.RecordReader
import me.meeshy.core.e2ee.vault.RecordTransaction
import me.meeshy.core.e2ee.vault.RecordVault
import me.meeshy.sdk.model.e2ee.SafetyNumber
import me.meeshy.sdk.model.e2ee.SafetyNumberReading
import me.meeshy.sdk.model.e2ee.SafetyNumberScan
import me.meeshy.sdk.model.e2ee.SafetyNumberText
import me.meeshy.sdk.model.e2ee.SafetyNumberVerdict
import org.signal.libsignal.protocol.IdentityKey
import org.signal.libsignal.protocol.fingerprint.Fingerprint
import org.signal.libsignal.protocol.fingerprint.FingerprintVersionMismatchException

/**
 * Le calcul du numéro de sécurité d'un appareil de contact, v1 (#12520, #24451), miroir de `E2EESafetyNumberComputation`
 * (iOS), sans état : une empreinte entre deux appareils, et le verdict d'un code lu devant elle.
 *
 * Référence : X3DH § 4.1 et PQXDH § 4.2 (« Authentication ») ; le calcul est `NumericFingerprintGenerator` de libsignal
 * ([E2eeFingerprint]), sans rien recomposer. Paramètres et vecteurs communs : `packages/shared/fixtures/e2ee-safety-number/`.
 * Modèle de menace : serveur compromis ACTIF qui présente sa propre clé sous l'adresse d'un appareil du contact.
 */
public object E2eeSafetyNumberComputation {
    /** Un appareil et sa clé publique d'identité, telle que libsignal la sérialise (33 octets, préfixe `0x05`). */
    public class Device(public val userId: String, public val deviceId: Int, public val identityKey: ByteArray)

    /** Lève `InvalidKeyException` si une des deux clés ne se relit pas. */
    public fun fingerprint(local: Device, remote: Device): Fingerprint = E2eeFingerprint.between(
        E2eeFingerprint.safetyNumberIdentifier(local.userId, local.deviceId), IdentityKey(local.identityKey),
        E2eeFingerprint.safetyNumberIdentifier(remote.userId, remote.deviceId), IdentityKey(remote.identityKey),
    )

    /** Le verdict du TEXTE d'un QR lu : les règles 1 à 3 d'abord ([SafetyNumberVerdict.of]), puis la comparaison de libsignal. */
    public fun verdict(qrPayload: String, expected: Fingerprint): SafetyNumberVerdict =
        SafetyNumberVerdict.of(qrPayload) { scanned -> verdict(scanned, expected) }

    /**
     * La règle 4 : `ScannableFingerprint.compareTo` croise les deux moitiés, donc mon propre code, ou celui d'un autre
     * contact, ne rend jamais [SafetyNumberVerdict.MATCH].
     */
    public fun verdict(scanned: ByteArray, expected: Fingerprint): SafetyNumberVerdict = try {
        if (expected.scannableFingerprint.compareTo(scanned)) SafetyNumberVerdict.MATCH else SafetyNumberVerdict.MISMATCH
    } catch (_: FingerprintVersionMismatchException) {
        SafetyNumberVerdict.UNSUPPORTED_VERSION
    } catch (_: Exception) {
        SafetyNumberVerdict.UNREADABLE
    }
}

/** La marque « vérifié » d'un appareil d'un contact : la clé comparée (base64) et l'heure LOCALE de la comparaison. */
@Serializable
internal data class E2eePeerVerification(val identityKey: String, val verifiedAt: Long)

/** La marque « vérifié », lue et écrite DANS une transaction du coffre, miroir de `E2EEPeerVerificationRecords` (iOS). */
internal object E2eePeerVerificationRecords {
    class KnownDevice(val deviceId: Int, val identityKey: ByteArray)

    /** Le compte en minuscules : la marque d'un appareil est la même quelle que soit la casse servie (#18973). */
    private fun key(userId: String, deviceId: Int): String = "${userId.lowercase()}.$deviceId"

    /**
     * Les appareils du contact avec lesquels ce téléphone a une session, et la clé d'identité que le COFFRE leur connaît.
     * Un appareil que la passerelle a dit périmé n'a plus de session : il sort de la liste. Triés par numéro.
     */
    fun devices(userId: String, reader: RecordReader): List<KnownDevice> = reader.keys(RecordKind.REMOTE_IDENTITY)
        .mapNotNull { key ->
            val deviceId = key.substringAfterLast('.').toIntOrNull()
            if (deviceId == null || !isSameAccount(key.substringBeforeLast('.'), userId)) return@mapNotNull null
            if (reader.load(RecordKind.SESSION, key) == null) return@mapNotNull null
            reader.load(RecordKind.REMOTE_IDENTITY, key)?.let { KnownDevice(deviceId, it) }
        }
        .distinctBy { it.deviceId to base64(it.identityKey) }
        .sortedWith(compareBy({ it.deviceId }, { base64(it.identityKey) }))

    /** La marque de cet appareil ; une marque illisible ne vérifie rien. */
    fun verification(userId: String, deviceId: Int, reader: RecordReader): E2eePeerVerification? = try {
        reader.load(RecordKind.VERIFIED_PEER_IDENTITY, key(userId, deviceId))
            ?.let { recordJson.decodeFromString(E2eePeerVerification.serializer(), it.decodeToString()) }
    } catch (_: Exception) {
        null
    }

    /** L'heure de la comparaison, seulement si la clé marquée est celle que le coffre tient AUJOURD'HUI pour cet appareil. */
    fun verifiedAt(userId: String, device: KnownDevice, reader: RecordReader): Long? {
        val mark = verification(userId, device.deviceId, reader) ?: return null
        return mark.verifiedAt.takeIf { unbase64(mark.identityKey)?.contentEquals(device.identityKey) == true }
    }

    fun mark(identityKey: ByteArray, userId: String, deviceId: Int, atMillis: Long, transaction: RecordTransaction) {
        val record = E2eePeerVerification(base64(identityKey), atMillis)
        transaction.save(
            RecordKind.VERIFIED_PEER_IDENTITY,
            key(userId, deviceId),
            recordJson.encodeToString(E2eePeerVerification.serializer(), record).toByteArray(),
        )
    }

    fun clear(userId: String, deviceId: Int, transaction: RecordTransaction) {
        transaction.remove(RecordKind.VERIFIED_PEER_IDENTITY, key(userId, deviceId))
    }
}

/**
 * Les numéros de sécurité d'un contact et leur vérification par QR (#12520, #24451), miroir de `E2EESafetyNumbers` (iOS).
 * Tout se lit et s'écrit dans le coffre de CE téléphone : rien ne part au serveur, et rien n'en vient — la clé comparée est
 * celle que le coffre a apprise à l'ouverture de la session, jamais une clé relue à l'annuaire (ce type n'a pas d'annuaire).
 *
 * Portée : une identité par appareil donne un numéro par PAIRE d'appareils. « Vérifié » dit qu'un code lu correspondait ;
 * la composition reste dans le périmètre de la revue cryptographique externe (#3710).
 *
 * @param nowMillis l'heure LOCALE qui date une vérification
 */
public class E2eeSafetyNumbers(
    private val local: E2eeEnrolledDevice,
    private val vault: RecordVault,
    private val nowMillis: () -> Long = System::currentTimeMillis,
) {
    /**
     * Un numéro par appareil du contact avec lequel ce téléphone a une session ; rien pour moi-même (mes appareils passent
     * par l'approbation, spec § 3.5), ni depuis le coffre d'un autre enrôlement.
     */
    public fun numbers(peerUserId: String): List<SafetyNumber> = vault.read { reader ->
        if (!serves(peerUserId, reader)) return@read emptyList()
        E2eePeerVerificationRecords.devices(peerUserId, reader).map { device ->
            val fingerprint = fingerprint(device, peerUserId)
            SafetyNumber(
                deviceId = device.deviceId,
                identityKey = base64(device.identityKey),
                displayable = fingerprint.displayableFingerprint.displayText,
                qrPayload = SafetyNumberText.encode(fingerprint.scannableFingerprint.serialized),
                verifiedAt = E2eePeerVerificationRecords.verifiedAt(peerUserId, device, reader),
            )
        }
    }

    /**
     * Compare le texte d'un QR lu aux numéros du contact. Un [SafetyNumberVerdict.MATCH] marque l'appareil correspondant
     * vérifié, pour la clé comparée, dans la transaction même de la comparaison. Lève [E2eeForeignVaultException] si le
     * coffre n'est pas celui de cet enrôlement, ou si le « contact » est moi.
     */
    public fun verify(qrPayload: String, peerUserId: String): SafetyNumberScan {
        val scanned = when (val read = SafetyNumberText.read(qrPayload)) {
            SafetyNumberReading.Unreadable -> return SafetyNumberScan(SafetyNumberVerdict.UNREADABLE, deviceId = null)
            SafetyNumberReading.UnsupportedVersion -> return SafetyNumberScan(SafetyNumberVerdict.UNSUPPORTED_VERSION, deviceId = null)
            is SafetyNumberReading.Scannable -> read.bytes
        }
        val at = nowMillis()
        return vault.write { transaction ->
            if (!serves(peerUserId, transaction)) throw E2eeForeignVaultException()
            val devices = E2eePeerVerificationRecords.devices(peerUserId, transaction)
            val verdicts = devices.map { E2eeSafetyNumberComputation.verdict(scanned, fingerprint(it, peerUserId)) }
            val matched = devices.getOrNull(verdicts.indexOf(SafetyNumberVerdict.MATCH))
                ?: return@write SafetyNumberScan(SafetyNumberVerdict.strongest(verdicts), deviceId = null)
            E2eePeerVerificationRecords.mark(matched.identityKey, peerUserId, matched.deviceId, at, transaction)
            SafetyNumberScan(SafetyNumberVerdict.MATCH, matched.deviceId)
        }
    }

    /** Retire la marque « vérifié » d'un appareil du contact. */
    public fun clearVerification(peerUserId: String, deviceId: Int) {
        vault.write { transaction ->
            if (!serves(peerUserId, transaction)) throw E2eeForeignVaultException()
            E2eePeerVerificationRecords.clear(peerUserId, deviceId, transaction)
        }
    }

    private fun serves(peerUserId: String, reader: RecordReader): Boolean =
        !local.device.isMe(peerUserId) && E2eeEnrollmentRecords.load(reader) == local.device

    private fun fingerprint(device: E2eePeerVerificationRecords.KnownDevice, peerUserId: String): Fingerprint =
        E2eeSafetyNumberComputation.fingerprint(
            local = E2eeSafetyNumberComputation.Device(local.device.userId, local.device.deviceId, local.identity.keyPair.publicKey.serialize()),
            remote = E2eeSafetyNumberComputation.Device(peerUserId, device.deviceId, device.identityKey),
        )
}
