package me.meeshy.core.e2ee.linking

import com.google.common.truth.Truth.assertThat
import java.io.IOException
import java.util.Base64
import kotlinx.coroutines.test.runTest
import me.meeshy.core.e2ee.content.E2eeContent
import me.meeshy.core.e2ee.device.E2eeDirectoryClient
import me.meeshy.core.e2ee.flow.E2eeTestDevice
import me.meeshy.core.e2ee.flow.FakeE2eeServer
import me.meeshy.core.e2ee.open.E2eeOpenOutcome
import me.meeshy.core.e2ee.seal.E2eeMessageSealer
import me.meeshy.core.e2ee.store.E2eeDeviceAddress
import me.meeshy.core.e2ee.store.E2eeOwnDeviceApprovals
import me.meeshy.core.e2ee.store.E2eePlaintextEntry
import me.meeshy.core.e2ee.vault.RecordKind
import me.meeshy.core.e2ee.wire.E2eeDeviceBundle
import me.meeshy.core.e2ee.wire.E2eeSealedMessage
import me.meeshy.core.e2ee.wire.E2eeServedEnvelope
import me.meeshy.core.e2ee.wire.E2eeUserBundles
import me.meeshy.core.e2ee.wire.LibsignalSendRequest
import org.junit.Test

/**
 * L'approbation de mes propres appareils (#14617, spec § 3.5), jumeau de `E2EEOwnDeviceLinkingTests` (iOS) : sans elle, mes
 * messages chiffrés n'atteignent jamais mon autre téléphone. Modèle de menace : un serveur compromis qui ajoute un appareil
 * à mon compte, substitue la clé d'un de mes appareils dans l'annuaire, ou reprend une place.
 */
class E2eeOwnDeviceLinkingTest {
    private val alice = "a1".repeat(12)
    private val bob = "b2".repeat(12)
    private val conversation = "c3".repeat(12)
    private val server = FakeE2eeServer()

    private fun E2eeTestDevice.linking(directory: E2eeDirectoryClient = session) =
        E2eeOwnDeviceLinking(enrolled, cipher, directory, vault)

    private val E2eeTestDevice.deviceId: Int get() = enrolled.device.deviceId
    private val E2eeTestDevice.identityKey: ByteArray get() = enrolled.identity.keyPair.publicKey.serialize()

    private suspend fun device(account: String, on: FakeE2eeServer = server) = E2eeTestDevice(on, account).enroll()

    /** [approver] lit le QR que [approved] lui montre, puis confirme. */
    private suspend fun approve(approved: E2eeTestDevice, approver: E2eeTestDevice) {
        val code = approved.linking().pairingCode(approver.deviceId)
        approver.linking().approve(checkNotNull(approver.linking().candidate(code.qrPayload)))
    }

    private suspend fun E2eeTestDevice.send(text: String, to: String = bob): E2eeSealedMessage {
        lateinit var delivered: E2eeSealedMessage
        val clientMessageId = "cid_${server.wireLog.size}"
        val content = E2eeContent.compose(text, "fr", null, conversation, clientMessageId, 1L)
        sealer.sealAndDeliver(content, to) { sealed ->
            session.send(conversation, to, LibsignalSendRequest.of(clientMessageId, sealed, null))
            delivered = sealed
        }
        return delivered
    }

    private fun pending(device: E2eeTestDevice): List<E2eeServedEnvelope> =
        server.mailbox.filter { (target, _) -> target.userId == device.userId && target.deviceId == device.deviceId }.map { it.second }

    private fun E2eeTestDevice.pinned(deviceId: Int): ByteArray? = vault.read { E2eeOwnDeviceApprovals.pinned(deviceId, it) }

    private fun E2eeTestDevice.readable(envelope: E2eeServedEnvelope): String? =
        (opener.open(envelope) as? E2eeOpenOutcome.Opened)?.content?.text

    // Approbation

    @Test
    fun myTwoDevices_showTheSameSixtyDigits_andDifferentCodes() = runTest {
        val android = device(alice)
        val iPhone = device(alice)

        val onAndroid = android.linking().pairingCode(iPhone.deviceId)
        val onIPhone = iPhone.linking().pairingCode(android.deviceId)

        assertThat(onAndroid.displayable).isEqualTo(onIPhone.displayable)
        assertThat(onAndroid.displayable).hasLength(60)
        assertThat(onAndroid.qrPayload).isNotEqualTo(onIPhone.qrPayload)
    }

    @Test
    fun approvingBothWays_myMessageReachesMyOtherPhone_andNoPlaintextReachesTheWire() = runTest {
        val android = device(alice)
        val iPhone = device(alice)
        device(bob)
        approve(iPhone, approver = android)
        approve(android, approver = iPhone)

        val sealed = android.send("sentinelle-7f3a")

        assertThat(sealed.unapprovedOwnDevices).isEmpty()
        assertThat(iPhone.readable(pending(iPhone).single())).isEqualTo("sentinelle-7f3a")
        assertThat(server.wireLog.filter { "sentinelle-7f3a" in it }).isEmpty()
    }

    @Test
    fun aCopySentBeforeTheSecondApproval_waits_thenOpens() = runTest {
        val android = device(alice)
        val iPhone = device(alice)
        device(bob)
        approve(iPhone, approver = android)
        android.send("entre les deux")
        val copy = pending(iPhone).single()

        val before = iPhone.opener.open(copy)
        approve(android, approver = iPhone)

        assertThat(before).isEqualTo(E2eeOpenOutcome.Deferred(copy.id))
        assertThat(iPhone.readable(copy)).isEqualTo("entre les deux")
    }

    @Test
    fun aMatchingCode_pinsNothingUntilConfirmed() = runTest {
        val android = device(alice)
        val iPhone = device(alice)

        val candidate = android.linking().candidate(iPhone.linking().pairingCode(android.deviceId).qrPayload)

        assertThat(candidate?.deviceId).isEqualTo(iPhone.deviceId)
        assertThat(candidate?.identityKey).isEqualTo(iPhone.identityKey)
        assertThat(android.pinned(iPhone.deviceId)).isNull()
    }

    @Test
    fun ownDevices_saysWhichIsApproved_andForgetsADeviceNoLongerListed() = runTest {
        val android = device(alice)
        val iPhone = device(alice)
        val iPad = device(alice)
        approve(iPhone, approver = android)
        approve(iPad, approver = android)

        val listed = android.linking().ownDevices()
        server.active(alice).first { it.deviceId == iPad.deviceId }.retired = true
        val afterRetirement = android.linking().ownDevices()

        assertThat(listed.map { it.deviceId to it.approved }).containsExactly(iPhone.deviceId to true, iPad.deviceId to true).inOrder()
        assertThat(afterRetirement.map { it.deviceId }).containsExactly(iPhone.deviceId)
        assertThat(android.pinned(iPad.deviceId)).isNull()
    }

    @Test
    fun revokingAnApproval_stopsTheCopies() = runTest {
        val android = device(alice)
        val iPhone = device(alice)
        device(bob)
        approve(iPhone, approver = android)

        android.linking().revoke(iPhone.deviceId)
        val sealed = android.send("plus de copie")

        assertThat(sealed.unapprovedOwnDevices).containsExactly(iPhone.deviceId)
        assertThat(pending(iPhone)).isEmpty()
    }

    @Test
    fun showingMyCode_keepsAnExistingSession_withItsRatchet() = runTest {
        val android = device(alice)
        val iPhone = device(alice)
        device(bob)
        approve(iPhone, approver = android)
        android.send("un")
        val session = { android.vault.read { it.load(RecordKind.SESSION, "$alice.${iPhone.deviceId}") } }
        val before = session()

        android.linking().pairingCode(iPhone.deviceId)

        assertThat(before).isNotNull()
        assertThat(session()).isEqualTo(before)
    }

    @Test
    fun aCodeTowardsADeviceThatIsNotMine_isRefused() = runTest {
        val android = device(alice)

        val refused = runCatching { android.linking().pairingCode(42) }.exceptionOrNull()

        assertThat(refused).isInstanceOf(E2eeUnknownOwnDeviceException::class.java)
    }

    // Serveur compromis

    @Test
    fun aKeySubstitutedByTheServer_neverMatches_andNothingIsPinned() = runTest {
        val android = device(alice)
        val iPhone = device(alice)
        device(bob)
        val mallory = device(alice, on = FakeE2eeServer())
        val lying = ScriptedDirectory(android.session) { bundle ->
            if (bundle.deviceId == iPhone.deviceId) bundle.copy(identityKey = Base64.getEncoder().encodeToString(mallory.identityKey)) else bundle
        }

        val candidate = android.linking(lying).candidate(iPhone.linking().pairingCode(android.deviceId).qrPayload)
        val sealed = android.send("non")

        assertThat(candidate).isNull()
        assertThat(android.pinned(iPhone.deviceId)).isNull()
        assertThat(sealed.envelopes.map { it.userId }).containsExactly(bob)
    }

    @Test
    fun aContactsCode_orGarbage_matchesNothing() = runTest {
        val android = device(alice)
        device(alice)
        val bobPhone = device(bob)
        val bobMac = device(bob)

        val fromContact = android.linking().candidate(bobPhone.linking().pairingCode(bobMac.deviceId).qrPayload)
        val fromGarbage = android.linking().candidate("meeshy-device-link:v1:cGFzIHVuIGNvZGU")

        assertThat(fromContact).isNull()
        assertThat(fromGarbage).isNull()
    }

    @Test
    fun aPhantomDeviceWithoutBundle_doesNotHideMyRealDevice() = runTest {
        val android = device(alice)
        val phantom = device(alice)
        val iPhone = device(alice)
        val silent = ScriptedDirectory(android.session, drops = phantom.deviceId) { it }

        val candidate = android.linking(silent).candidate(iPhone.linking().pairingCode(android.deviceId).qrPayload)

        assertThat(candidate?.deviceId).isEqualTo(iPhone.deviceId)
    }

    /** Le réseau coupé n'est pas « ce code n'est à aucun de vos appareils » : l'écran doit dire la vraie raison. */
    @Test
    fun aNetworkFailureWhileReadingACode_isNotANoMatch() = runTest {
        val android = device(alice)
        val iPhone = device(alice)
        val offline = ScriptedDirectory(android.session, failsFor = alice) { it }

        val failure = runCatching { android.linking(offline).candidate(iPhone.linking().pairingCode(android.deviceId).qrPayload) }

        assertThat(failure.exceptionOrNull()).isInstanceOf(IOException::class.java)
    }

    @Test
    fun aReinstalledDeviceOnTheSameSlot_isNoLongerApproved_andCanBeApprovedAgain() = runTest {
        val android = device(alice)
        val iPhone = device(alice)
        device(bob)
        approve(iPhone, approver = android)
        android.send("avant")
        server.active(alice).first { it.deviceId == iPhone.deviceId }.retired = true
        val reinstalled = device(alice)

        val status = android.linking().ownDevices()
        approve(reinstalled, approver = android)
        val sealed = android.send("après")

        assertThat(reinstalled.deviceId).isEqualTo(iPhone.deviceId)
        assertThat(status.map { it.approved }).containsExactly(false)
        assertThat(sealed.envelopes.filter { it.userId == alice }.map { it.registrationId }).containsExactly(reinstalled.enrolled.device.registrationId)
    }

    @Test
    fun aCopyFromMyReinstalledDevice_beforeIReapproveIt_waits() = runTest {
        val android = device(alice)
        val iPhone = device(alice)
        device(bob)
        approve(iPhone, approver = android)
        approve(android, approver = iPhone)
        server.active(alice).first { it.deviceId == iPhone.deviceId }.retired = true
        val reinstalled = device(alice)
        approve(android, approver = reinstalled)
        reinstalled.send("depuis l'iPhone réinstallé")
        val copy = pending(android).single()

        assertThat(android.opener.open(copy)).isEqualTo(E2eeOpenOutcome.Deferred(copy.id))
    }

    @Test
    fun myOwnCopy_relabelledAsMyContact_neverOpensAsHisWords() = runTest {
        val android = device(alice)
        val iPhone = device(alice)
        val bobPhone = device(bob)
        approve(iPhone, approver = android)
        approve(android, approver = iPhone)
        android.send("c'est moi qui l'ai écrit")
        val copy = pending(iPhone).single()

        val outcome = iPhone.opener.open(copy.copy(senderUserId = bob, senderDeviceId = bobPhone.deviceId))

        assertThat(outcome).isNotInstanceOf(E2eeOpenOutcome.Opened::class.java)
        assertThat(iPhone.cipher.remoteRegistrationId(E2eeDeviceAddress(bob, bobPhone.deviceId))).isNull()
    }

    @Test
    fun aCopyUnderAnotherKeyThanMyPin_neverOpens_andWaits() = runTest {
        val android = device(alice)
        val iPhone = device(alice)
        device(bob)
        approve(iPhone, approver = android)
        android.send("x")
        val copy = pending(iPhone).single()
        iPhone.vault.write { E2eeOwnDeviceApprovals.approve(android.deviceId, ByteArray(33) { 7 }, null, it) }

        assertThat(iPhone.opener.open(copy)).isEqualTo(E2eeOpenOutcome.Deferred(copy.id))
        assertThat(iPhone.plaintexts.entry(copy.messageId)).isNotInstanceOf(E2eePlaintextEntry.Readable::class.java)
    }

    @Test
    fun aNetworkErrorOnMyOwnBundles_failsTheSend_insteadOfDroppingMyCopy() = runTest {
        val android = device(alice)
        val iPhone = device(alice)
        device(bob)
        approve(iPhone, approver = android)
        val sealer = E2eeMessageSealer(android.enrolled.device, android.cipher, ScriptedDirectory(android.session, failsFor = alice) { it }, android.vault)

        val result = runCatching {
            sealer.sealAndDeliver(E2eeContent.compose("hors ligne", "fr", null, conversation, "cid", 1L), bob) { }
        }

        assertThat(result.exceptionOrNull()).isInstanceOf(IOException::class.java)
    }

    /** Un annuaire qui ment sur les bundles de mon compte, en tait un, ou tombe. */
    private class ScriptedDirectory(
        private val honest: E2eeDirectoryClient,
        private val drops: Int? = null,
        private val failsFor: String? = null,
        private val rewrite: (E2eeDeviceBundle) -> E2eeDeviceBundle,
    ) : E2eeDirectoryClient by honest {
        override suspend fun bundles(userId: String, deviceIds: List<Int>?): E2eeUserBundles {
            if (userId == failsFor) throw IOException("offline")
            val served = honest.bundles(userId, deviceIds)
            return served.copy(devices = served.devices.filter { it.deviceId != drops }.map(rewrite))
        }
    }
}
