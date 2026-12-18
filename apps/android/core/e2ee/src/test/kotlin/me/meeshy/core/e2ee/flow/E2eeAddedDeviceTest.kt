package me.meeshy.core.e2ee.flow

import com.google.common.truth.Truth.assertThat
import java.util.Base64
import kotlinx.coroutines.test.runTest
import me.meeshy.core.e2ee.content.E2eeContent
import me.meeshy.core.e2ee.open.E2eeOpenOutcome
import me.meeshy.core.e2ee.seal.E2eeMessageSealer
import me.meeshy.core.e2ee.session.E2eeCiphertext
import me.meeshy.core.e2ee.store.E2eeDeviceAddress
import me.meeshy.core.e2ee.store.E2eeIdentityChangeKind
import me.meeshy.core.e2ee.store.E2eeIdentityChanges
import me.meeshy.core.e2ee.store.E2eeIdentityLearning
import me.meeshy.core.e2ee.store.MeeshySignalProtocolStore
import me.meeshy.core.e2ee.vault.RecordKind
import me.meeshy.core.e2ee.vault.RecordReader
import me.meeshy.core.e2ee.vault.RecordTransaction
import me.meeshy.core.e2ee.vault.RecordVault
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

    /**
     * Bob écrit le premier depuis UN de ses deux appareils : sa liste est arrêtée en réception seulement. Ma première
     * réponse découvre l'autre dans l'annuaire sans trace, et quand il m'écrit ensuite de celui-là, il est déjà connu.
     */
    @Test
    fun theOtherDeviceOfAContactWhoWroteFirst_isNotAnAddition_whenIFirstReply_norWhenItWritesAfterwards() = runTest {
        val phone = E2eeTestDevice(server, alice).enroll()
        val first = E2eeTestDevice(server, bob).enroll()
        val second = E2eeTestDevice(server, bob).enroll()
        first.send("c'est Bob", to = alice)
        phone.opener.open(lastEnvelopeTo(alice))

        phone.send("bonjour Bob", to = bob)
        val afterMyFirstReply = phone.changes(of = bob)
        second.send("depuis mon ordinateur", to = alice)
        val opened = phone.opener.open(lastEnvelopeTo(alice))

        assertThat(afterMyFirstReply).isEmpty()
        assertThat(opened).isInstanceOf(E2eeOpenOutcome.Opened::class.java)
        assertThat(phone.changes(of = bob)).isEmpty()
    }

    /** Avant tout envoi de ma part : un second appareil qui m'écrit au nom de Bob ne passe plus en silence. */
    @Test
    fun aSecondDeviceWritingBeforeMyFirstSend_leavesATrace() = runTest {
        val phone = E2eeTestDevice(server, alice).enroll()
        val first = E2eeTestDevice(server, bob).enroll()
        val second = E2eeTestDevice(server, bob).enroll()
        first.send("depuis mon téléphone", to = alice)
        phone.opener.open(lastEnvelopeTo(alice))

        second.send("depuis mon ordinateur", to = alice)
        val opened = phone.opener.open(lastEnvelopeTo(alice))

        assertThat(opened).isInstanceOf(E2eeOpenOutcome.Opened::class.java)
        val change = phone.changes(of = bob).single()
        assertThat(change.kind).isEqualTo(E2eeIdentityChangeKind.DEVICE_ADDED)
        assertThat(change.deviceId).isEqualTo(second.enrolled.device.deviceId)
    }

    /** Une enveloppe que libsignal refuse n'arrête rien : le marqueur part avec l'ouverture, ou pas du tout. */
    @Test
    fun anEnvelopeThatDoesNotOpen_doesNotSettleTheList() = runTest {
        val phone = E2eeTestDevice(server, alice).enroll()
        val first = E2eeTestDevice(server, bob).enroll()
        first.send("c'est Bob", to = alice)
        val envelope = lastEnvelopeTo(alice)

        val outcome = phone.opener.open(envelope.copy(body = envelope.body.reversed()))

        assertThat(outcome).isNotInstanceOf(E2eeOpenOutcome.Opened::class.java)
        assertThat(phone.vault.read { E2eeIdentityChanges.isSettled(bob, E2eeIdentityLearning.RECEIVING, it) }).isFalse()
    }

    /** Migration : un coffre d'avant cette règle connaît déjà Bob ; son prochain appareil se dit, sans attendre un envoi. */
    @Test
    fun aContactKnownBeforeThisRule_isSettledAtTheFirstIdentitySaved() = runTest {
        val phone = E2eeTestDevice(server, alice).enroll()
        val identity = phone.enrolled.identity
        val carol = "d4".repeat(12)
        phone.vault.write { it.save(RecordKind.REMOTE_IDENTITY, "$bob.1", IdentityKeyPair.generate().publicKey.serialize()) }

        phone.vault.write { transaction ->
            val store = MeeshySignalProtocolStore(identity, transaction, ownUserId = alice)
            store.saveIdentity(SignalProtocolAddress(carol, 1), IdentityKeyPair.generate().publicKey)
            store.saveIdentity(SignalProtocolAddress(carol, 2), IdentityKeyPair.generate().publicKey)
            store.saveIdentity(SignalProtocolAddress(bob, 2), IdentityKeyPair.generate().publicKey)
        }

        assertThat(phone.changes(of = carol)).isEmpty()
        val change = phone.changes(of = bob).single()
        assertThat(change.kind).isEqualTo(E2eeIdentityChangeKind.DEVICE_ADDED)
        assertThat(change.deviceId).isEqualTo(2)
    }

    /**
     * #18973 — un `PreKeySignalMessage` signé d'une AUTRE paire, présenté sous le compte de Bob en MAJUSCULES : l'ouvreur
     * l'écarte, et le chiffreur atteint sans lui le lit comme une clé REMPLACÉE, jamais comme un appareil ajouté ni en silence.
     */
    @Test
    fun aPreKeyForgedUnderTheUppercaseAccount_isAReplacedKey_neverAnAddedDevice() = runTest {
        val phone = E2eeTestDevice(server, alice).enroll()
        E2eeTestDevice(server, bob).enroll()
        phone.send("bonjour", to = bob)
        val place = server.active(bob).single()
        server.devices.remove(place)
        val impostor = E2eeTestDevice(server, bob).enroll()
        impostor.send("c'est toujours moi", to = alice)
        val forged = lastEnvelopeTo(alice).copy(senderUserId = bob.uppercase())

        val served = phone.opener.open(forged)
        phone.cipher.decrypt(
            E2eeCiphertext(forged.type, Base64.getDecoder().decode(forged.body)),
            E2eeDeviceAddress(forged.senderUserId, forged.senderDeviceId),
        ) { _, _ -> }

        assertThat(served).isInstanceOf(E2eeOpenOutcome.Malformed::class.java)
        assertThat(place.deviceId).isEqualTo(forged.senderDeviceId)
        assertThat(phone.changes(of = bob).single().kind).isEqualTo(E2eeIdentityChangeKind.KEY_REPLACED)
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
        assertThat(phone.vault.read { E2eeIdentityChanges.isSettled(bob, E2eeIdentityLearning.SENDING, it) }).isTrue()
    }

    private class RefusingVault(private val inner: RecordVault) : RecordVault {
        var refuses = false

        override fun <T> read(block: (RecordReader) -> T): T = inner.read(block)

        override fun <T> write(block: (RecordTransaction) -> T): T {
            if (refuses) throw IllegalStateException("vault refused")
            return inner.write(block)
        }
    }

    /** Un envoi parti ne se rejoue pas parce que le coffre refuse le marqueur ; le refus ne reste pas muet pour autant. */
    @Test
    fun aVaultThatRefusesToSettle_doesNotUndoTheSend_andIsReported() = runTest {
        val phone = E2eeTestDevice(server, alice).enroll()
        E2eeTestDevice(server, bob).enroll()
        val vault = RefusingVault(phone.vault)
        val reported = mutableListOf<Throwable>()
        val sealer = E2eeMessageSealer(phone.enrolled.device, phone.cipher, phone.session, vault) { reported += it }

        val messageId = sealer.sealAndDeliver(E2eeContent.compose("bonjour", "fr", null, conversation, "cid_settle", 1L), bob) { sealed ->
            vault.refuses = true
            phone.session.send(conversation, bob, LibsignalSendRequest.of("cid_settle", sealed, null))
        }

        assertThat(messageId).isNotEmpty()
        assertThat(reported.single()).isInstanceOf(IllegalStateException::class.java)
        assertThat(phone.vault.read { E2eeIdentityChanges.isSettled(bob, E2eeIdentityLearning.RECEIVING, it) }).isFalse()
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
            E2eeIdentityChanges.settle(alice, E2eeIdentityLearning.SENDING, transaction)
            E2eeIdentityChanges.settle(bob, E2eeIdentityLearning.SENDING, transaction)
            store.saveIdentity(SignalProtocolAddress(alice, 3), IdentityKeyPair.generate().publicKey)
            store.saveIdentity(SignalProtocolAddress(alice.uppercase(), 4), IdentityKeyPair.generate().publicKey)
            store.saveIdentity(SignalProtocolAddress(bob, 2), IdentityKeyPair.generate().publicKey)
        }

        assertThat(phone.changes(of = alice)).isEmpty()
        assertThat(phone.changes(of = bob).single().deviceId).isEqualTo(2)
    }
}
