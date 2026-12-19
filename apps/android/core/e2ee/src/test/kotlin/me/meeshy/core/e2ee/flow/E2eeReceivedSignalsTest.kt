package me.meeshy.core.e2ee.flow

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.test.runTest
import me.meeshy.core.e2ee.content.E2eeContent
import me.meeshy.core.e2ee.open.E2eeOpenOutcome
import me.meeshy.core.e2ee.safety.E2eePeerVerificationRecords
import me.meeshy.core.e2ee.signal.E2eeSignalInbox
import me.meeshy.core.e2ee.store.E2eePlaintextEntry
import me.meeshy.core.e2ee.vault.RecordKind
import me.meeshy.core.e2ee.wire.LibsignalSendRequest
import org.junit.Test

/**
 * #18981 (AND-03, minimum de #13202) — une suppression pour tous chiffrée, AUTHENTIFIÉE par libsignal comme venant de
 * l'auteur du message visé et rangée dans la même conversation, retire son clair du coffre ; et les signaux reçus partent
 * avec leur conversation (un signal `edit` porte du texte).
 *
 * #24493 — l'OUVERTURE de l'enveloppe n'efface rien : elle range le signal, et la boîte (`E2eeSignalInbox.eraseDeleted`,
 * que l'app n'appelle qu'après sa retenue d'identité) est le seul site qui efface. Le clair ne part que sur un appareil
 * prouvé : celui qui l'a écrit, ou un appareil du contact dont j'ai comparé le numéro de sécurité.
 */
class E2eeReceivedSignalsTest {
    private val alice = "64f0c0ffee0000000000aaaa"
    private val bob = "64f0c0ffee0000000000bbbb"
    private val conversation = "64f0c0ffee000000000c0001"

    private suspend fun pair(): Triple<FakeE2eeServer, E2eeTestDevice, E2eeTestDevice> {
        val server = FakeE2eeServer()
        return Triple(server, E2eeTestDevice(server, alice).enroll(), E2eeTestDevice(server, bob).enroll())
    }

    private suspend fun send(from: E2eeTestDevice, to: String, text: String): String {
        val content = E2eeContent.compose(text, null, null, conversation, "cid_$text", 1L)
        return from.sealer.sealAndDeliver(content, to) { from.session.send(conversation, to, LibsignalSendRequest.of("cid_$text", it)) }
    }

    private suspend fun signal(from: E2eeTestDevice, to: String, json: String, cid: String): String =
        from.sealer.sealAndDeliverRaw(json.toByteArray(), to) { from.session.send(conversation, to, LibsignalSendRequest.of(cid, it)) }

    private fun delete(from: E2eeTestDevice, target: String): String =
        """{${header(from)},"kind":"delete-for-everyone","s":1,"sentAt":2,"target":"$target"}"""

    /** Ce que l'app fait d'une suppression jugée applicable : la boîte l'efface, ou la retient (`false`). */
    private fun applyPending(device: E2eeTestDevice): List<Boolean> {
        val inbox = E2eeSignalInbox(device.vault, device.userId)
        return inbox.pending().map { inbox.eraseDeleted(it, nowMillis = 5L) }
    }

    private fun header(author: E2eeTestDevice): String =
        "\"authorDeviceId\":${author.enrolled.device.deviceId},\"authorUserId\":\"${author.userId}\",\"conversationId\":\"$conversation\""

    @Test
    fun aDeleteForEveryoneFromTheAuthor_erasesTheMessageOnTheDevice() = runTest {
        val (_, a, b) = pair()
        val target = send(a, bob, "à effacer")
        assertThat(b.opener.catchUp().single()).isInstanceOf(E2eeOpenOutcome.Opened::class.java)

        signal(a, bob, delete(a, target), "cid_del")
        b.opener.catchUp()

        assertThat(applyPending(b)).containsExactly(true)
        assertThat(b.plaintexts.entry(target)).isNotInstanceOf(E2eePlaintextEntry.Readable::class.java)
    }

    /** L'ouverture précède la retenue que l'app pose tant qu'une alerte d'identité n'est pas lue : elle ne détruit donc rien. */
    @Test
    fun openingADeleteForEveryone_erasesNothing_theInboxDoes() = runTest {
        val (_, a, b) = pair()
        val target = send(a, bob, "encore là")
        b.opener.catchUp()

        signal(a, bob, delete(a, target), "cid_del")
        val opened = b.opener.catchUp().single()

        assertThat(opened).isInstanceOf(E2eeOpenOutcome.Signal::class.java)
        assertThat((b.plaintexts.entry(target) as E2eePlaintextEntry.Readable).content.text).isEqualTo("encore là")
        assertThat(E2eeSignalInbox(b.vault, bob).pending().single().target).isEqualTo(target)
    }

    /**
     * Serveur compromis : un appareil de plus sous le compte d'Alice, appris sans trace. Il signe une suppression du message
     * que le VRAI appareil d'Alice a écrit : le clair reste au coffre, et ne part qu'une fois cet appareil vérifié.
     */
    @Test
    fun aDeleteForEveryoneFromAnotherDeviceOfTheAuthor_isWithheld_untilThatDeviceIsVerified() = runTest {
        val (server, a, b) = pair()
        val target = send(a, bob, "écrit par le téléphone")
        b.opener.catchUp()
        val added = E2eeTestDevice(server, alice).enroll()

        signal(added, bob, delete(added, target), "cid_del")
        b.opener.catchUp()

        assertThat(applyPending(b)).containsExactly(false)
        assertThat((b.plaintexts.entry(target) as E2eePlaintextEntry.Readable).content.text).isEqualTo("écrit par le téléphone")

        val addedId = added.enrolled.device.deviceId
        b.vault.write { transaction ->
            val key = E2eePeerVerificationRecords.devices(alice, transaction).single { it.deviceId == addedId }.identityKey
            E2eePeerVerificationRecords.mark(key, alice, addedId, atMillis = 4L, transaction = transaction)
        }

        assertThat(applyPending(b)).containsExactly(true)
        assertThat(b.plaintexts.entry(target)).isEqualTo(E2eePlaintextEntry.DeletedForEveryone(conversation))
    }

    /** Une marque « vérifié » posée sur une AUTRE clé que celle que le coffre tient pour cet appareil ne prouve rien. */
    @Test
    fun aVerificationOfAnotherKey_doesNotReleaseTheDeletion() = runTest {
        val (server, a, b) = pair()
        val target = send(a, bob, "gardé")
        b.opener.catchUp()
        val added = E2eeTestDevice(server, alice).enroll()
        signal(added, bob, delete(added, target), "cid_del")
        b.opener.catchUp()

        b.vault.write { E2eePeerVerificationRecords.mark(byteArrayOf(5, 1, 2, 3), alice, added.enrolled.device.deviceId, atMillis = 4L, transaction = it) }

        assertThat(applyPending(b)).containsExactly(false)
        assertThat(b.plaintexts.entry(target)).isInstanceOf(E2eePlaintextEntry.Readable::class.java)
    }

    /** Un clair rangé sans appareil auteur (client plus ancien) : aucun appareil non vérifié ne le fait effacer. */
    @Test
    fun aPlaintextWithoutAnAuthorDevice_isNotErasedByAnUnverifiedDevice() = runTest {
        val (_, a, b) = pair()
        b.plaintexts.save(E2eePlaintextEntry.Readable(E2eeContent.compose("ancien", null, null, conversation, "cid_old", 1L), alice), listOf("m-old"))

        signal(a, bob, delete(a, "m-old"), "cid_del")
        b.opener.catchUp()

        assertThat(applyPending(b)).containsExactly(false)
        assertThat((b.plaintexts.entry("m-old") as E2eePlaintextEntry.Readable).content.text).isEqualTo("ancien")
    }

    @Test
    fun aDeleteForEveryoneFromAnotherMember_erasesNothing() = runTest {
        val (server, a, b) = pair()
        val carol = E2eeTestDevice(server, "64f0c0ffee0000000000cccc").enroll()
        val target = send(a, bob, "à garder")
        b.opener.catchUp()

        signal(carol, bob, delete(carol, target), "cid_forged")
        b.opener.catchUp()
        applyPending(b)

        assertThat((b.plaintexts.entry(target) as E2eePlaintextEntry.Readable).content.text).isEqualTo("à garder")
    }

    @Test
    fun aDeleteForEveryoneOfMyOwnMessage_fromMyPeer_erasesNothing() = runTest {
        val (_, a, b) = pair()
        b.plaintexts.save(E2eePlaintextEntry.Readable(E2eeContent.compose("le mien", null, null, conversation, "cid_mine", 1L), bob), listOf("m-mine"))

        signal(a, bob, delete(a, "m-mine"), "cid_del")
        b.opener.catchUp()
        applyPending(b)

        assertThat((b.plaintexts.entry("m-mine") as E2eePlaintextEntry.Readable).content.text).isEqualTo("le mien")
    }

    @Test
    fun aDeletedMessage_saysItWasDeleted_inItsConversation() = runTest {
        val (_, a, b) = pair()
        val target = send(a, bob, "à effacer")
        b.opener.catchUp()

        signal(a, bob, delete(a, target), "cid_del")
        b.opener.catchUp()
        applyPending(b)

        assertThat(b.plaintexts.entry(target)).isEqualTo(E2eePlaintextEntry.DeletedForEveryone(conversation))
        b.plaintexts.remove(listOf(target))
        assertThat(b.plaintexts.entry(target)).isEqualTo(E2eePlaintextEntry.DeletedForEveryone(conversation))
        b.plaintexts.removeConversation(conversation, Long.MAX_VALUE)
        assertThat(b.plaintexts.entry(target)).isNull()
    }

    @Test
    fun aReceivedSignal_leavesTheVaultWithItsConversation() = runTest {
        val (_, a, b) = pair()
        signal(a, bob, """{${header(a)},"kind":"edit","s":1,"sentAt":1,"target":"m0","text":"texte modifié secret"}""", "cid_edit")
        assertThat(b.opener.catchUp().single()).isInstanceOf(E2eeOpenOutcome.Signal::class.java)

        b.plaintexts.removeConversation(conversation, Long.MAX_VALUE)

        assertThat(b.vault.read { it.keys(RecordKind.SIGNAL_RECEIVED) }).isEmpty()
    }
}
