package me.meeshy.core.e2ee.flow

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.test.runTest
import me.meeshy.core.e2ee.content.E2eeContent
import me.meeshy.core.e2ee.open.E2eeOpenOutcome
import me.meeshy.core.e2ee.store.E2eeIdentityChangeKind
import me.meeshy.core.e2ee.store.E2eeIdentityChanges
import me.meeshy.core.e2ee.store.MeeshySignalProtocolStore
import me.meeshy.core.e2ee.wire.E2eeServedEnvelope
import me.meeshy.core.e2ee.wire.LibsignalSendRequest
import org.junit.Test
import org.signal.libsignal.protocol.IdentityKeyPair
import org.signal.libsignal.protocol.SignalProtocolAddress

/**
 * Un appareil AJOUTÉ au compte d'un contact déjà connu laisse une trace (#24342, suite de #18982). Modèle de menace : un
 * serveur actif qui inscrit SON appareil sous un numéro de plus chez Bob ; il recevrait les messages suivants d'Alice et
 * écrirait au nom de Bob sans remplacer aucune clé. Rien n'est refusé (TOFU avec alerte) : rien ne passe en silence.
 */
class E2eeAddedDeviceTest {
    private val alice = "a1".repeat(12)
    private val bob = "b2".repeat(12)
    private val conversation = "c3".repeat(12)
    private val server = FakeE2eeServer()

    private suspend fun E2eeTestDevice.send(text: String, to: String) {
        val clientMessageId = "cid_${server.wireLog.size}"
        sealer.sealAndDeliver(E2eeContent.compose(text, "fr", null, conversation, clientMessageId, 1L), to) { sealed ->
            session.send(conversation, to, LibsignalSendRequest.of(clientMessageId, sealed, null))
        }
    }

    private fun lastEnvelopeTo(account: String): E2eeServedEnvelope = server.mailbox.last { it.first.userId == account }.second

    private fun E2eeTestDevice.changes(of: String) = vault.read { E2eeIdentityChanges.of(of, it) }

    @Test
    fun theDevicesFoundTogetherByTheFirstSend_areNotAdditions() = runTest {
        val phone = E2eeTestDevice(server, alice).enroll()
        E2eeTestDevice(server, bob).enroll()
        E2eeTestDevice(server, bob).enroll()

        phone.send("bonjour", to = bob)
        phone.send("encore", to = bob)

        assertThat(phone.changes(of = bob)).isEmpty()
    }

    @Test
    fun aDeviceAddedAfterAnAcceptedSend_leavesATrace_whenSendingAgain() = runTest {
        val phone = E2eeTestDevice(server, alice).enroll()
        E2eeTestDevice(server, bob).enroll()
        phone.send("bonjour", to = bob)
        val added = E2eeTestDevice(server, bob).enroll()

        phone.send("toujours là ?", to = bob)
        phone.send("et encore", to = bob)

        val change = phone.changes(of = bob).single()
        assertThat(change.kind).isEqualTo(E2eeIdentityChangeKind.DEVICE_ADDED)
        assertThat(change.deviceId).isEqualTo(added.enrolled.device.deviceId)
        assertThat(change.changedAt).isGreaterThan(0L)
    }

    @Test
    fun aMessageFromADeviceNeverSeen_leavesATrace_andIsNotSilent() = runTest {
        val phone = E2eeTestDevice(server, alice).enroll()
        val first = E2eeTestDevice(server, bob).enroll()
        first.send("c'est Bob", to = alice)
        phone.opener.open(lastEnvelopeTo(alice))
        phone.send("bonjour Bob", to = bob)
        val added = E2eeTestDevice(server, bob).enroll()

        added.send("c'est toujours moi", to = alice)
        val opened = phone.opener.open(lastEnvelopeTo(alice))

        assertThat(opened).isInstanceOf(E2eeOpenOutcome.Opened::class.java)
        val change = phone.changes(of = bob).single()
        assertThat(change.kind).isEqualTo(E2eeIdentityChangeKind.DEVICE_ADDED)
        assertThat(change.deviceId).isEqualTo(added.enrolled.device.deviceId)
    }

    /** Bob écrit le premier depuis UN de ses deux appareils : ma première réponse découvre l'autre, ce n'est pas un ajout. */
    @Test
    fun theOtherDeviceOfAContactWhoWroteFirst_isNotAnAddition_whenIFirstReply() = runTest {
        val phone = E2eeTestDevice(server, alice).enroll()
        val first = E2eeTestDevice(server, bob).enroll()
        E2eeTestDevice(server, bob).enroll()
        first.send("c'est Bob", to = alice)
        phone.opener.open(lastEnvelopeTo(alice))

        phone.send("bonjour Bob", to = bob)

        assertThat(phone.changes(of = bob)).isEmpty()
    }

    /**
     * Avant mon premier envoi accepté, la liste de Bob n'est pas arrêtée : ses appareils s'apprennent un à un (TOFU), y
     * compris en réception. Même règle qu'iOS ; ce que cela laisse hors du modèle de menace est dit dans #24342.
     */
    @Test
    fun aSecondDeviceWritingBeforeMyFirstSend_isLearntWithoutATrace() = runTest {
        val phone = E2eeTestDevice(server, alice).enroll()
        val first = E2eeTestDevice(server, bob).enroll()
        val second = E2eeTestDevice(server, bob).enroll()
        first.send("depuis mon téléphone", to = alice)
        phone.opener.open(lastEnvelopeTo(alice))

        second.send("depuis mon ordinateur", to = alice)
        phone.opener.open(lastEnvelopeTo(alice))

        assertThat(phone.changes(of = bob)).isEmpty()
    }

    /** Un envoi REFUSÉ n'arrête rien : la liste ne s'arrête que sur ce que la passerelle a accepté. */
    @Test
    fun aSendThatWasNotAccepted_doesNotSettleTheList() = runTest {
        val phone = E2eeTestDevice(server, alice).enroll()
        E2eeTestDevice(server, bob).enroll()
        val refused = runCatching {
            phone.sealer.sealAndDeliver<Unit>(E2eeContent.compose("perdu", "fr", null, conversation, "cid_refused", 1L), bob) {
                throw IllegalStateException("réseau coupé")
            }
        }
        E2eeTestDevice(server, bob).enroll()

        phone.send("bonjour", to = bob)

        assertThat(refused.isFailure).isTrue()
        assertThat(phone.changes(of = bob)).isEmpty()
        assertThat(phone.vault.read { E2eeIdentityChanges.isSettled(bob, it) }).isTrue()
    }

    @Test
    fun aReadAddition_isSilent_whileTheDeviceKeepsItsKey() = runTest {
        val phone = E2eeTestDevice(server, alice).enroll()
        E2eeTestDevice(server, bob).enroll()
        phone.send("un", to = bob)
        val added = E2eeTestDevice(server, bob).enroll()
        phone.send("deux", to = bob)
        val read = phone.changes(of = bob).map { it.id }.toSet()
        phone.vault.write { E2eeIdentityChanges.acknowledge(bob, read, it) }

        phone.send("trois", to = bob)
        added.send("reçu", to = alice)
        phone.opener.open(lastEnvelopeTo(alice))

        assertThat(phone.changes(of = bob)).isEmpty()
    }

    @Test
    fun aReplacedKey_isStillSaidAsReplaced() = runTest {
        val phone = E2eeTestDevice(server, alice).enroll()
        E2eeTestDevice(server, bob).enroll()
        phone.send("bonjour", to = bob)
        val place = server.active(bob).single()
        server.devices.remove(place)
        E2eeTestDevice(server, bob).enroll()

        phone.send("toujours là ?", to = bob)

        assertThat(phone.changes(of = bob).single().kind).isEqualTo(E2eeIdentityChangeKind.KEY_REPLACED)
    }

    /** Mes propres appareils ne passent pas par là : ils ont leur approbation par QR (#14617). */
    @Test
    fun aDeviceOfMyOwnAccount_isNeverSaidAsAdded() = runTest {
        val phone = E2eeTestDevice(server, alice).enroll()
        val identity = phone.enrolled.identity

        phone.vault.write { transaction ->
            val store = MeeshySignalProtocolStore(identity, transaction, ownUserId = alice)
            store.saveIdentity(SignalProtocolAddress(alice, 2), IdentityKeyPair.generate().publicKey)
            store.saveIdentity(SignalProtocolAddress(bob, 1), IdentityKeyPair.generate().publicKey)
            E2eeIdentityChanges.settle(alice, transaction)
            E2eeIdentityChanges.settle(bob, transaction)
            store.saveIdentity(SignalProtocolAddress(alice, 3), IdentityKeyPair.generate().publicKey)
            store.saveIdentity(SignalProtocolAddress(alice.uppercase(), 4), IdentityKeyPair.generate().publicKey)
            store.saveIdentity(SignalProtocolAddress(bob, 2), IdentityKeyPair.generate().publicKey)
        }

        assertThat(phone.changes(of = alice)).isEmpty()
        assertThat(phone.changes(of = bob).single().deviceId).isEqualTo(2)
    }
}
