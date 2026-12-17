package me.meeshy.core.e2ee.flow

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.test.runTest
import me.meeshy.core.e2ee.vault.RecordKind
import me.meeshy.core.e2ee.content.E2eeContent
import me.meeshy.core.e2ee.open.E2eeOpenOutcome
import me.meeshy.core.e2ee.store.E2eeIdentityChanges
import me.meeshy.core.e2ee.wire.E2eeServedEnvelope
import me.meeshy.core.e2ee.wire.LibsignalSendRequest
import org.junit.Test

/**
 * La clé de sécurité d'un contact qui CHANGE laisse une trace (#18982). Modèle de menace : un serveur actif qui présente sa
 * propre paire comme celle de l'appareil de Bob. Rien n'est refusé ici (TOFU avec alerte) : rien ne passe en silence.
 */
class E2eeIdentityChangeTest {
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

    /** Une AUTRE paire de clés, servie à la place de Bob : réinstallation de Bob, ou serveur qui l'imite. */
    private suspend fun takeOverBob(): E2eeTestDevice {
        val place = server.active(bob).single()
        server.devices.remove(place)
        val replacement = E2eeTestDevice(server, bob).enroll()
        check(replacement.enrolled.device.deviceId == place.deviceId) { "the replacement did not take Bob's place" }
        return replacement
    }

    @Test
    fun theFirstKeyOfAContact_isNotAChange() = runTest {
        val phone = E2eeTestDevice(server, alice).enroll()
        E2eeTestDevice(server, bob).enroll()

        phone.send("bonjour", to = bob)
        phone.send("encore", to = bob)

        assertThat(phone.changes(of = bob)).isEmpty()
    }

    @Test
    fun aMessageUnderAnotherKey_leavesADatedTrace_andIsNotSilent() = runTest {
        val phone = E2eeTestDevice(server, alice).enroll()
        val first = E2eeTestDevice(server, bob).enroll()
        first.send("c'est Bob", to = alice)
        phone.opener.open(lastEnvelopeTo(alice))
        val impostor = takeOverBob()

        impostor.send("c'est toujours moi", to = alice)
        val opened = phone.opener.open(lastEnvelopeTo(alice))

        assertThat(opened).isInstanceOf(E2eeOpenOutcome.Opened::class.java)
        val change = phone.changes(of = bob).single()
        assertThat(change.deviceId).isEqualTo(impostor.enrolled.device.deviceId)
        assertThat(change.changedAt).isGreaterThan(0L)
    }

    @Test
    fun sendingUnderAnotherKey_leavesATraceToo() = runTest {
        val phone = E2eeTestDevice(server, alice).enroll()
        E2eeTestDevice(server, bob).enroll()
        phone.send("bonjour", to = bob)
        takeOverBob()

        phone.send("toujours là ?", to = bob)

        assertThat(phone.changes(of = bob)).hasSize(1)
    }

    @Test
    fun anAcknowledgedChange_isSilent_untilTheNextOne() = runTest {
        val phone = E2eeTestDevice(server, alice).enroll()
        E2eeTestDevice(server, bob).enroll()
        phone.send("un", to = bob)
        takeOverBob()
        phone.send("deux", to = bob)

        val read = phone.changes(of = bob).map { it.id }.toSet()
        phone.vault.write { E2eeIdentityChanges.acknowledge(bob, read, it) }
        val afterReading = phone.changes(of = bob)
        takeOverBob()
        phone.send("trois", to = bob)

        assertThat(afterReading).isEmpty()
        assertThat(phone.changes(of = bob)).hasSize(1)
    }

    /** Une trace abîmée ne se tait pas, et ne fait pas taire celles des autres appareils (audit du 2026-12-17). */
    @Test
    fun anUnreadableTrace_staysUnread_besideTheOthers_untilAcknowledged() = runTest {
        val phone = E2eeTestDevice(server, alice).enroll()
        E2eeTestDevice(server, bob).enroll()
        phone.send("un", to = bob)
        takeOverBob()
        phone.send("deux", to = bob)
        phone.vault.write { it.save(RecordKind.REMOTE_IDENTITY_CHANGE, "$bob.7", "abîmé".toByteArray()) }

        val unread = phone.changes(of = bob)
        assertThat(unread.map { it.deviceId }).contains(7)
        assertThat(unread).hasSize(2)

        phone.vault.write { E2eeIdentityChanges.acknowledge(bob, unread.map { it.id }.toSet(), it) }
        assertThat(phone.changes(of = bob)).isEmpty()
    }

    @Test
    fun acknowledgingWhatWasShown_keepsAChangeThatArrivedMeanwhile() = runTest {
        val phone = E2eeTestDevice(server, alice).enroll()
        E2eeTestDevice(server, bob).enroll()
        phone.send("un", to = bob)
        takeOverBob()
        phone.send("deux", to = bob)
        val shown = phone.changes(of = bob).map { it.id }.toSet()
        takeOverBob()
        phone.send("trois", to = bob)

        phone.vault.write { E2eeIdentityChanges.acknowledge(bob, shown, it) }

        assertThat(phone.changes(of = bob)).hasSize(1)
    }

    @Test
    fun theChangeOfOneContact_isNeverSaidOfAnother() = runTest {
        val phone = E2eeTestDevice(server, alice).enroll()
        E2eeTestDevice(server, bob).enroll()
        phone.send("un", to = bob)
        takeOverBob()
        phone.send("deux", to = bob)

        assertThat(phone.changes(of = "d4".repeat(12))).isEmpty()
        assertThat(phone.changes(of = bob.uppercase())).hasSize(1)
    }
}
