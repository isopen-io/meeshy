package me.meeshy.core.e2ee.linking

import me.meeshy.core.e2ee.device.E2eeDirectoryClient
import me.meeshy.core.e2ee.device.E2eeEnrolledDevice
import me.meeshy.core.e2ee.session.E2eeSessionCipher
import me.meeshy.core.e2ee.store.E2eeDeviceAddress
import me.meeshy.core.e2ee.store.E2eeOwnDeviceApprovals
import me.meeshy.core.e2ee.store.unbase64
import me.meeshy.core.e2ee.vault.RecordKind
import me.meeshy.core.e2ee.vault.RecordVault
import me.meeshy.core.e2ee.wire.E2eeDeviceListing
import org.signal.libsignal.protocol.IdentityKey
import org.signal.libsignal.protocol.InvalidKeyException
import org.signal.libsignal.protocol.fingerprint.Fingerprint
import org.signal.libsignal.protocol.fingerprint.FingerprintParsingException
import org.signal.libsignal.protocol.fingerprint.FingerprintVersionMismatchException

/**
 * Le code qu'un de mes appareils montre pour être approuvé par un autre. [displayable] (60 chiffres) se MONTRE seulement :
 * leur comparaison à l'œil n'approuve rien ; seul le QR lu ([qrPayload]) désigne un appareil.
 */
public data class E2eePairingCode(val deviceId: Int, val displayable: String, val qrPayload: String)

/**
 * L'appareil dont l'empreinte correspond au code lu. Seul [E2eeOwnDeviceLinking.candidate] en fabrique un : ce type est la
 * preuve de la correspondance, et rien n'est épinglé avant la confirmation de l'utilisateur ([E2eeOwnDeviceLinking.approve]).
 */
public class E2eePairingCandidate internal constructor(public val deviceId: Int, public val registrationId: Int, internal val key: ByteArray) {
    public val identityKey: ByteArray get() = key.copyOf()
}

public data class E2eeOwnDeviceStatus(val deviceId: Int, val registrationId: Int, val approved: Boolean)

/** L'annuaire n'annonce pas (ou plus) cet appareil sur mon compte, ou ne sert pas sa clé. */
public class E2eeUnknownOwnDeviceException(public val deviceId: Int) : Exception("not one of my devices")

/**
 * L'approbation de mes propres appareils (#14617, spec § 3.5), miroir de `E2EEOwnDeviceLinking` (iOS). Un sens à la fois : A
 * lit le QR de B et confirme, puis B lit celui de A et confirme. Une clé substituée par le serveur donne une autre empreinte :
 * rien ne correspond, rien ne s'épingle. Ce type ne touche JAMAIS aux sessions : il lit une clé publique (session courante ou
 * bundle) et range une approbation.
 */
public class E2eeOwnDeviceLinking(
    private val local: E2eeEnrolledDevice,
    private val cipher: E2eeSessionCipher,
    private val directory: E2eeDirectoryClient,
    private val vault: RecordVault,
) {
    private val userId: String get() = local.device.userId

    /** Mes autres appareils actifs. L'approbation d'un appareil que l'annuaire n'annonce plus est effacée : c'est le sens sûr. */
    public suspend fun ownDevices(): List<E2eeOwnDeviceStatus> {
        val listed = others()
        forgetApprovalsNotIn(listed)
        return listed.map { E2eeOwnDeviceStatus(it.deviceId, it.registrationId, isApproved(it)) }
    }

    /** Mon code, propre à la paire : il ne vaut que pour l'appareil [deviceId]. */
    public suspend fun pairingCode(deviceId: Int): E2eePairingCode {
        val listing = others().firstOrNull { it.deviceId == deviceId } ?: throw E2eeUnknownOwnDeviceException(deviceId)
        val identityKey = currentIdentity(listing) ?: throw E2eeUnknownOwnDeviceException(deviceId)
        val fingerprint = fingerprint(deviceId, identityKey) ?: throw E2eeUnknownOwnDeviceException(deviceId)
        return E2eePairingCode(
            deviceId,
            fingerprint.displayableFingerprint.displayText,
            E2eePairingPayload.encode(fingerprint.scannableFingerprint.serialized),
        )
    }

    /**
     * Celui de mes appareils dont l'empreinte correspond au QR lu ; `null` si aucun, ou si le texte n'est pas un code
     * d'appairage. Un appareil dont l'annuaire ne sert pas la clé ne masque pas les autres ; une panne du réseau, elle, LÈVE :
     * elle ne se lit jamais « ce code n'est à aucun de vos appareils ».
     */
    public suspend fun candidate(qrPayload: String): E2eePairingCandidate? {
        val scanned = E2eePairingPayload.decode(qrPayload) ?: return null
        others().forEach { listing ->
            val identityKey = currentIdentity(listing) ?: return@forEach
            if (fingerprint(listing.deviceId, identityKey)?.matches(scanned) == true) {
                return E2eePairingCandidate(listing.deviceId, listing.registrationId, identityKey)
            }
        }
        return null
    }

    /** Épingle la clé du candidat, après confirmation de l'utilisateur. */
    public fun approve(candidate: E2eePairingCandidate) {
        vault.write { E2eeOwnDeviceApprovals.approve(candidate.deviceId, candidate.key, candidate.registrationId, it) }
    }

    public fun revoke(deviceId: Int) {
        vault.write { E2eeOwnDeviceApprovals.revoke(deviceId, it) }
    }

    private suspend fun others(): List<E2eeDeviceListing> =
        directory.devices(userId).devices.filter { it.deviceId != local.device.deviceId }

    private fun address(deviceId: Int): E2eeDeviceAddress = E2eeDeviceAddress(userId, deviceId)

    private fun forgetApprovalsNotIn(listed: List<E2eeDeviceListing>) {
        val active = listed.map { it.deviceId.toString() }.toSet()
        val gone = vault.read { it.keys(RecordKind.APPROVED_OWN_DEVICE) }.filterNot { it in active }
        if (gone.isEmpty()) return
        vault.write { transaction -> gone.forEach { transaction.remove(RecordKind.APPROVED_OWN_DEVICE, it) } }
    }

    /**
     * Approuvé : une approbation de la génération que l'annuaire annonce (une place reprise par une réinstallation n'en
     * hérite pas, #12543), et aucune session de cette génération qui dise une AUTRE clé.
     */
    private fun isApproved(listing: E2eeDeviceListing): Boolean {
        val approval = vault.read { E2eeOwnDeviceApprovals.approval(listing.deviceId, it) } ?: return false
        if (!approval.covers(listing.registrationId)) return false
        val address = address(listing.deviceId)
        if (cipher.remoteRegistrationId(address) != listing.registrationId) return true
        val pinned = unbase64(approval.identityKey) ?: return false
        return cipher.remoteIdentity(address)?.contentEquals(pinned) == true
    }

    /**
     * La clé publique de la génération annoncée : celle de la session courante si elle vise cette génération, sinon celle d'un
     * bundle. Aucune session n'est ouverte ni effacée ici.
     */
    private suspend fun currentIdentity(listing: E2eeDeviceListing): ByteArray? {
        val address = address(listing.deviceId)
        if (cipher.remoteRegistrationId(address) == listing.registrationId) cipher.remoteIdentity(address)?.let { return it }
        return directory.bundles(userId, listOf(listing.deviceId)).devices
            .firstOrNull { it.deviceId == listing.deviceId && it.registrationId == listing.registrationId }
            ?.let { unbase64(it.identityKey) }
    }

    private fun fingerprint(deviceId: Int, identityKey: ByteArray): Fingerprint? {
        val remote = try {
            IdentityKey(identityKey)
        } catch (_: InvalidKeyException) {
            return null
        }
        return E2eeFingerprint.between(
            E2eeFingerprint.ownDeviceIdentifier(userId, local.device.deviceId), local.identity.keyPair.publicKey,
            E2eeFingerprint.ownDeviceIdentifier(userId, deviceId), remote,
        )
    }

    private fun Fingerprint.matches(scanned: ByteArray): Boolean = try {
        scannableFingerprint.compareTo(scanned)
    } catch (_: FingerprintParsingException) {
        false
    } catch (_: FingerprintVersionMismatchException) {
        false
    }
}
