package me.meeshy.core.e2ee.safety

import com.google.common.truth.Truth.assertThat
import java.util.Base64
import kotlinx.coroutines.test.runTest
import me.meeshy.core.e2ee.content.E2eeContent
import me.meeshy.core.e2ee.flow.E2eeTestDevice
import me.meeshy.core.e2ee.flow.FakeE2eeServer
import me.meeshy.core.e2ee.linking.E2eeFingerprint
import me.meeshy.core.e2ee.linking.E2eePairingPayload
import me.meeshy.core.e2ee.open.E2eeOpenOutcome
import me.meeshy.core.e2ee.store.E2eeForeignVaultException
import me.meeshy.core.e2ee.store.E2eeIdentityChangeKind
import me.meeshy.core.e2ee.store.E2eeIdentityChanges
import me.meeshy.core.e2ee.store.E2eeLocalIdentity
import me.meeshy.core.e2ee.store.MeeshySignalProtocolStore
import me.meeshy.core.e2ee.vault.InMemoryRecordBackend
import me.meeshy.core.e2ee.vault.RecordKind
import me.meeshy.core.e2ee.vault.TransactionalRecordVault
import me.meeshy.core.e2ee.wire.LibsignalSendRequest
import me.meeshy.sdk.model.e2ee.PeerVerificationStanding
import me.meeshy.sdk.model.e2ee.SafetyNumberScan
import me.meeshy.sdk.model.e2ee.SafetyNumberText
import me.meeshy.sdk.model.e2ee.SafetyNumberVerdict
import org.junit.Assert.assertThrows
import org.junit.Test
import org.signal.libsignal.protocol.IdentityKeyPair
import org.signal.libsignal.protocol.SignalProtocolAddress

/**
 * #24451 — le numéro de sécurité d'un contact et sa vérification par QR sur Android, jumeau de `E2EESafetyNumberTests`
 * (iOS). Référence : X3DH § 4.1, PQXDH § 4.2 ; `NumericFingerprintGenerator` de libsignal. Modèle de menace : serveur
 * compromis ACTIF qui présente sa propre clé sous l'adresse d'un appareil du contact, ou lui ajoute un appareil.
 */
class E2eeSafetyNumbersTest {
    private val alice = "a1".repeat(12)
    private val bob = "b2".repeat(12)
    private val carol = "c3".repeat(12)
    private val conversation = "d4".repeat(12)
    private val server = FakeE2eeServer()

    private fun numbers(on: E2eeTestDevice, now: () -> Long = { 1L }) = E2eeSafetyNumbers(on.enrolled, on.vault, now)

    private suspend fun E2eeTestDevice.send(text: String, to: String) {
        val clientMessageId = "cid_${server.wireLog.size}"
        sealer.sealAndDeliver(E2eeContent.compose(text, "fr", null, conversation, clientMessageId, 1L), to) { sealed ->
            session.send(conversation, to, LibsignalSendRequest.of(clientMessageId, sealed, null))
        }
    }

    /** [receiver] ouvre la dernière enveloppe qui lui est adressée, sur CET appareil. */
    private fun openLast(receiver: E2eeTestDevice) {
        val envelope = server.mailbox.last { it.first.userId == receiver.userId && it.first.deviceId == receiver.enrolled.device.deviceId }.second
        assertThat(receiver.opener.open(envelope)).isInstanceOf(E2eeOpenOutcome.Opened::class.java)
    }

    /** Deux appareils qui se sont écrit : chacun tient la clé et une session de l'autre. */
    private suspend fun acquainted(first: E2eeTestDevice, second: E2eeTestDevice) {
        first.send("bonjour", to = second.userId)
        openLast(second)
    }

    /** Une AUTRE paire de clés servie sous le numéro d'un appareil : sa réinstallation, ou un serveur qui l'imite. */
    private suspend fun takeOver(occupant: E2eeTestDevice): E2eeTestDevice {
        val place = server.active(occupant.userId).single { it.deviceId == occupant.enrolled.device.deviceId }
        server.devices.remove(place)
        val replacement = E2eeTestDevice(server, occupant.userId).enroll()
        check(replacement.enrolled.device.deviceId == place.deviceId) { "the replacement did not take the device's place" }
        check(replacement.enrolled.identity.identityKeyBase64 != occupant.enrolled.identity.identityKeyBase64)
        return replacement
    }

    private fun shownBy(device: E2eeTestDevice, to: String): String = numbers(device).numbers(to).single().qrPayload

    // Le numéro

    @Test
    fun beforeAnyExchange_thereIsNoNumber() = runTest {
        val phone = E2eeTestDevice(server, alice).enroll()
        E2eeTestDevice(server, bob).enroll()

        assertThat(numbers(phone).numbers(bob)).isEmpty()
    }

    @Test
    fun bothSidesShowTheSameSixtyDigits_andDifferentCodes_computedOnTheVaultKey() = runTest {
        val phone = E2eeTestDevice(server, alice).enroll()
        val other = E2eeTestDevice(server, bob).enroll()
        acquainted(phone, other)

        val onAlice = numbers(phone).numbers(bob).single()
        val onBob = numbers(other).numbers(alice).single()

        assertThat(onAlice.displayable).isEqualTo(onBob.displayable)
        assertThat(onAlice.displayable).matches("[0-9]{60}")
        assertThat(onAlice.groups).hasSize(12)
        assertThat(onAlice.qrPayload).isNotEqualTo(onBob.qrPayload)
        assertThat(onAlice.deviceId).isEqualTo(other.enrolled.device.deviceId)
        assertThat(onAlice.identityKey).isEqualTo(other.enrolled.identity.identityKeyBase64)
        assertThat(onAlice.verifiedAt).isNull()
    }

    /** L'annuaire peut servir une AUTRE clé pour Bob : le numéro montré reste celui de la clé du coffre. */
    @Test
    fun aKeyTheDirectoryServesLater_doesNotChangeTheNumber_untilASessionLearnsIt() = runTest {
        val phone = E2eeTestDevice(server, alice).enroll()
        val other = E2eeTestDevice(server, bob).enroll()
        acquainted(phone, other)
        val before = numbers(phone).numbers(bob).single()

        takeOver(other)

        assertThat(numbers(phone).numbers(bob).single()).isEqualTo(before)
    }

    @Test
    fun myOwnAccount_hasNoSafetyNumber_inAnyCase() = runTest {
        val phone = E2eeTestDevice(server, alice).enroll()
        val other = E2eeTestDevice(server, bob).enroll()
        acquainted(phone, other)

        assertThat(numbers(phone).numbers(alice)).isEmpty()
        assertThat(numbers(phone).numbers(alice.uppercase())).isEmpty()
    }

    /** Le coffre lu sous un autre enrôlement ne rend ni ne vérifie rien. */
    @Test
    fun aVaultEnrolledForAnotherDevice_isWithheld() = runTest {
        val phone = E2eeTestDevice(server, alice).enroll()
        val other = E2eeTestDevice(server, bob).enroll()
        acquainted(phone, other)
        val code = shownBy(other, to = alice)
        val stranger = E2eeTestDevice(server, carol).enroll()
        val foreign = E2eeSafetyNumbers(stranger.enrolled, phone.vault)

        assertThat(foreign.numbers(bob)).isEmpty()
        assertThrows(E2eeForeignVaultException::class.java) { foreign.verify(code, bob) }
        assertThrows(E2eeForeignVaultException::class.java) { foreign.clearVerification(bob, other.enrolled.device.deviceId) }
    }

    @Test
    fun aDeviceWithoutSession_isNotListed() = runTest {
        val phone = E2eeTestDevice(server, alice).enroll()
        val other = E2eeTestDevice(server, bob).enroll()
        acquainted(phone, other)

        phone.cipher.deleteSession(other.enrolled.device.address)

        assertThat(numbers(phone).numbers(bob)).isEmpty()
    }

    // Le verdict d'un code lu

    @Test
    fun theContactsCode_matches_marksThatDeviceVerified_andSendsNothing() = runTest {
        val phone = E2eeTestDevice(server, alice).enroll()
        val other = E2eeTestDevice(server, bob).enroll()
        acquainted(phone, other)
        val shownByBob = shownBy(other, to = alice)
        val wireBefore = server.wireLog.toList()
        val mailboxBefore = server.mailbox.size
        val sut = numbers(phone, now = { 1_800_000_000_000L })

        val scan = sut.verify(shownByBob, bob)

        assertThat(scan).isEqualTo(SafetyNumberScan(SafetyNumberVerdict.MATCH, other.enrolled.device.deviceId))
        val after = sut.numbers(bob)
        assertThat(after.map { it.verifiedAt }).containsExactly(1_800_000_000_000L)
        assertThat(PeerVerificationStanding.of(after)).isEqualTo(PeerVerificationStanding.VERIFIED)
        assertThat(server.wireLog).isEqualTo(wireBefore)
        assertThat(server.mailbox).hasSize(mailboxBefore)
        assertThat(numbers(other).numbers(alice).map { it.isVerified }).containsExactly(false)
    }

    @Test
    fun theContactsAccountInAnotherCase_isTheSameContact() = runTest {
        val phone = E2eeTestDevice(server, alice).enroll()
        val other = E2eeTestDevice(server, bob).enroll()
        acquainted(phone, other)
        val sut = numbers(phone)

        val scan = sut.verify(shownBy(other, to = alice), bob.uppercase())

        assertThat(scan.verdict).isEqualTo(SafetyNumberVerdict.MATCH)
        assertThat(sut.numbers(bob).map { it.isVerified }).containsExactly(true)
        assertThat(sut.numbers(bob.uppercase()).map { it.isVerified }).containsExactly(true)
    }

    @Test
    fun myOwnCode_mismatches_andVerifiesNothing() = runTest {
        val phone = E2eeTestDevice(server, alice).enroll()
        val other = E2eeTestDevice(server, bob).enroll()
        acquainted(phone, other)
        val sut = numbers(phone)

        val scan = sut.verify(shownBy(phone, to = bob), bob)

        assertThat(scan).isEqualTo(SafetyNumberScan(SafetyNumberVerdict.MISMATCH, deviceId = null))
        assertThat(sut.numbers(bob).map { it.isVerified }).containsExactly(false)
    }

    @Test
    fun anotherContactsCode_mismatches_andVerifiesNothing() = runTest {
        val phone = E2eeTestDevice(server, alice).enroll()
        val other = E2eeTestDevice(server, bob).enroll()
        val third = E2eeTestDevice(server, carol).enroll()
        acquainted(phone, other)
        acquainted(phone, third)
        val sut = numbers(phone)

        val scan = sut.verify(shownBy(third, to = alice), bob)

        assertThat(scan.verdict).isEqualTo(SafetyNumberVerdict.MISMATCH)
        assertThat(sut.numbers(bob).map { it.isVerified }).containsExactly(false)
        assertThat(sut.numbers(carol).map { it.isVerified }).containsExactly(false)
    }

    @Test
    fun anUnreadableText_orAnUnknownVersion_saysSo_andVerifiesNothing() = runTest {
        val phone = E2eeTestDevice(server, alice).enroll()
        val other = E2eeTestDevice(server, bob).enroll()
        acquainted(phone, other)
        val sut = numbers(phone)
        val future = shownBy(other, to = alice).replace(":v1:", ":v2:")

        assertThat(sut.verify("https://meeshy.me/world", bob).verdict).isEqualTo(SafetyNumberVerdict.UNREADABLE)
        assertThat(sut.verify("", bob).verdict).isEqualTo(SafetyNumberVerdict.UNREADABLE)
        assertThat(sut.verify("meeshy-safety-number:v1:", bob).verdict).isEqualTo(SafetyNumberVerdict.UNREADABLE)
        assertThat(sut.verify(future, bob).verdict).isEqualTo(SafetyNumberVerdict.UNSUPPORTED_VERSION)
        assertThat(sut.numbers(bob).map { it.isVerified }).containsExactly(false)
    }

    /** Le domaine de l'appairage de mes appareils (#12976) : ni son texte, ni son empreinte sous le préfixe du numéro. */
    @Test
    fun anOwnDevicePairingCode_neverMatches() = runTest {
        val phone = E2eeTestDevice(server, alice).enroll()
        val other = E2eeTestDevice(server, bob).enroll()
        acquainted(phone, other)
        val sut = numbers(phone)
        val pairing = E2eeFingerprint.between(
            E2eeFingerprint.ownDeviceIdentifier(bob, other.enrolled.device.deviceId), other.enrolled.identity.keyPair.publicKey,
            E2eeFingerprint.ownDeviceIdentifier(alice, phone.enrolled.device.deviceId), phone.enrolled.identity.keyPair.publicKey,
        ).scannableFingerprint.serialized
        val underTheNumberPrefix = SafetyNumberText.encode(pairing)

        assertThat(sut.verify(E2eePairingPayload.encode(pairing), bob).verdict).isEqualTo(SafetyNumberVerdict.UNREADABLE)
        assertThat(sut.verify(underTheNumberPrefix, bob).verdict).isEqualTo(SafetyNumberVerdict.MISMATCH)
        assertThat(sut.numbers(bob).map { it.isVerified }).containsExactly(false)
    }

    @Test
    fun withNoKnownDevice_aReadableCodeNeverMatches() = runTest {
        val phone = E2eeTestDevice(server, alice).enroll()
        val other = E2eeTestDevice(server, bob).enroll()
        val third = E2eeTestDevice(server, carol).enroll()
        acquainted(phone, third)

        val scan = numbers(phone).verify(shownBy(third, to = alice), bob)

        assertThat(scan).isEqualTo(SafetyNumberScan(SafetyNumberVerdict.MISMATCH, deviceId = null))
        assertThat(other.vault.read { it.keys(RecordKind.VERIFIED_PEER_IDENTITY) }).isEmpty()
        assertThat(phone.vault.read { it.keys(RecordKind.VERIFIED_PEER_IDENTITY) }).isEmpty()
    }

    // « Vérifié » ne survit pas à la clé

    @Test
    fun aReplacedKey_changesTheNumber_losesVerified_andIsSaid() = runTest {
        val phone = E2eeTestDevice(server, alice).enroll()
        val honest = E2eeTestDevice(server, bob).enroll()
        acquainted(honest, phone)
        val sut = numbers(phone)
        val shownByBob = shownBy(honest, to = alice)
        assertThat(sut.verify(shownByBob, bob).verdict).isEqualTo(SafetyNumberVerdict.MATCH)
        val before = sut.numbers(bob).single()
        val impostor = takeOver(honest)

        acquainted(impostor, phone)

        val after = sut.numbers(bob).single()
        assertThat(before.isVerified).isTrue()
        assertThat(after.identityKey).isEqualTo(impostor.enrolled.identity.identityKeyBase64)
        assertThat(after.displayable).isNotEqualTo(before.displayable)
        assertThat(after.isVerified).isFalse()
        assertThat(PeerVerificationStanding.of(listOf(after))).isEqualTo(PeerVerificationStanding.UNVERIFIED)
        assertThat(phone.vault.read { E2eeIdentityChanges.of(bob, it) }.map { it.kind }).containsExactly(E2eeIdentityChangeKind.KEY_REPLACED)
        assertThat(phone.vault.read { it.keys(RecordKind.VERIFIED_PEER_IDENTITY) }).isEmpty()
        assertThat(sut.verify(shownByBob, bob).verdict).isEqualTo(SafetyNumberVerdict.MISMATCH)
    }

    /** Une marque restée au coffre pour une AUTRE clé que la courante ne vérifie rien (seconde garde, sans l'effacement). */
    @Test
    fun aMarkForAnotherKeyThanTheCurrentOne_verifiesNothing() = runTest {
        val phone = E2eeTestDevice(server, alice).enroll()
        val other = E2eeTestDevice(server, bob).enroll()
        acquainted(phone, other)
        val deviceId = other.enrolled.device.deviceId
        val anotherKey = IdentityKeyPair.generate().publicKey.serialize()

        phone.vault.write { E2eePeerVerificationRecords.mark(anotherKey, bob, deviceId, atMillis = 9L, transaction = it) }
        val withAnotherKey = numbers(phone).numbers(bob).single().verifiedAt
        phone.vault.write { it.save(RecordKind.VERIFIED_PEER_IDENTITY, "$bob.$deviceId", "pas du json".toByteArray()) }
        val unreadable = numbers(phone).numbers(bob).single().verifiedAt

        assertThat(withAnotherKey).isNull()
        assertThat(unreadable).isNull()
    }

    /** La marque est EFFACÉE avec le remplacement, pas seulement ignorée : la première clé revenue ne retrouve pas « vérifié ». */
    @Test
    fun saveIdentity_withAReplacedKey_erasesTheMark_inItsTransaction_evenIfTheFirstKeyComesBack() {
        val vault = TransactionalRecordVault(InMemoryRecordBackend())
        val address = SignalProtocolAddress(bob, 1)
        val first = IdentityKeyPair.generate().publicKey
        val second = IdentityKeyPair.generate().publicKey

        val marks = vault.write { transaction ->
            val store = MeeshySignalProtocolStore(E2eeLocalIdentity.generate(), transaction, ownUserId = alice)
            fun current() = E2eePeerVerificationRecords.verification(bob, 1, transaction)?.identityKey
            store.saveIdentity(address, first)
            E2eePeerVerificationRecords.mark(first.serialize(), bob, 1, atMillis = 5L, transaction = transaction)
            val marked = current()
            store.saveIdentity(address, first)
            val unchanged = current()
            store.saveIdentity(address, second)
            val replaced = current()
            store.saveIdentity(address, first)
            listOf(marked, unchanged, replaced, current())
        }

        val firstKey = Base64.getEncoder().encodeToString(first.serialize())
        assertThat(marks).containsExactly(firstKey, firstKey, null, null).inOrder()
        assertThat(vault.read { it.keys(RecordKind.VERIFIED_PEER_IDENTITY) }).isEmpty()
    }

    /** Le compte servi dans une AUTRE CASSE désigne le même appareil : sa clé remplacée efface la même marque. */
    @Test
    fun saveIdentity_withAReplacedKeyUnderAnotherCase_erasesTheMark() {
        val vault = TransactionalRecordVault(InMemoryRecordBackend())
        val first = IdentityKeyPair.generate().publicKey
        val second = IdentityKeyPair.generate().publicKey

        val mark = vault.write { transaction ->
            val store = MeeshySignalProtocolStore(E2eeLocalIdentity.generate(), transaction, ownUserId = alice)
            store.saveIdentity(SignalProtocolAddress(bob, 1), first)
            E2eePeerVerificationRecords.mark(first.serialize(), bob, 1, atMillis = 5L, transaction = transaction)
            store.saveIdentity(SignalProtocolAddress(bob.uppercase(), 1), second)
            E2eePeerVerificationRecords.verification(bob, 1, transaction)
        }

        assertThat(mark).isNull()
    }

    /** Une transaction qui échoue après le remplacement ne perd ni la clé d'avant ni sa marque : elles partent ensemble ou pas. */
    @Test
    fun aFailedTransaction_keepsBothTheFormerKeyAndItsMark() {
        val vault = TransactionalRecordVault(InMemoryRecordBackend())
        val address = SignalProtocolAddress(bob, 1)
        val first = IdentityKeyPair.generate().publicKey
        vault.write { transaction ->
            MeeshySignalProtocolStore(E2eeLocalIdentity.generate(), transaction, ownUserId = alice).saveIdentity(address, first)
            E2eePeerVerificationRecords.mark(first.serialize(), bob, 1, atMillis = 5L, transaction = transaction)
        }

        assertThrows(IllegalStateException::class.java) {
            vault.write { transaction ->
                MeeshySignalProtocolStore(E2eeLocalIdentity.generate(), transaction, ownUserId = alice)
                    .saveIdentity(address, IdentityKeyPair.generate().publicKey)
                error("la suite de l'ouverture échoue")
            }
        }

        assertThat(vault.read { it.load(RecordKind.REMOTE_IDENTITY, "$bob.1") }).isEqualTo(first.serialize())
        assertThat(vault.read { E2eePeerVerificationRecords.verification(bob, 1, it) }?.verifiedAt).isEqualTo(5L)
    }

    // Un appareil ajouté remet le contact en question

    @Test
    fun anAddedDevice_putsAVerifiedContactBackInQuestion() = runTest {
        val phone = E2eeTestDevice(server, alice).enroll()
        val first = E2eeTestDevice(server, bob).enroll()
        acquainted(phone, first)
        val sut = numbers(phone)
        assertThat(sut.verify(shownBy(first, to = alice), bob).verdict).isEqualTo(SafetyNumberVerdict.MATCH)
        val standingBefore = PeerVerificationStanding.of(sut.numbers(bob))
        val added = E2eeTestDevice(server, bob).enroll()

        phone.send("tu as un nouveau téléphone ?", to = bob)

        val after = sut.numbers(bob)
        val (firstId, addedId) = first.enrolled.device.deviceId to added.enrolled.device.deviceId
        assertThat(standingBefore).isEqualTo(PeerVerificationStanding.VERIFIED)
        assertThat(after.map { it.deviceId }).containsExactlyElementsIn(listOf(firstId, addedId).sorted()).inOrder()
        assertThat(after.single { it.deviceId == firstId }.isVerified).isTrue()
        assertThat(after.single { it.deviceId == addedId }.isVerified).isFalse()
        assertThat(PeerVerificationStanding.of(after)).isEqualTo(PeerVerificationStanding.PARTIALLY_VERIFIED)
        assertThat(after.first().displayable).isNotEqualTo(after.last().displayable)
    }

    @Test
    fun clearVerification_removesTheMarkOfThatDeviceOnly() = runTest {
        val phone = E2eeTestDevice(server, alice).enroll()
        val other = E2eeTestDevice(server, bob).enroll()
        acquainted(phone, other)
        val sut = numbers(phone)
        sut.verify(shownBy(other, to = alice), bob)

        sut.clearVerification(bob, other.enrolled.device.deviceId + 1)
        val untouched = sut.numbers(bob).map { it.isVerified }
        sut.clearVerification(bob, other.enrolled.device.deviceId)

        assertThat(untouched).containsExactly(true)
        assertThat(sut.numbers(bob).map { it.isVerified }).containsExactly(false)
    }
}
