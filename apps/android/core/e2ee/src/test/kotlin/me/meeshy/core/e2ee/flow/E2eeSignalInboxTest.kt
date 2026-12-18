package me.meeshy.core.e2ee.flow

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.test.runTest
import me.meeshy.core.e2ee.content.E2eeContent
import me.meeshy.core.e2ee.content.E2eeSignal
import me.meeshy.core.e2ee.content.E2eeSignalAction
import me.meeshy.core.e2ee.signal.E2eeSignalAuthority
import me.meeshy.core.e2ee.signal.E2eeSignalInbox
import me.meeshy.core.e2ee.signal.E2eeSignalRejection
import me.meeshy.core.e2ee.signal.E2eeSignalVerdict
import me.meeshy.core.e2ee.store.E2eePlaintextEntry
import me.meeshy.core.e2ee.store.E2eeReceivedSignal
import me.meeshy.core.e2ee.wire.LibsignalSendRequest
import org.junit.Test

/** Les signaux chiffrés reçus sur Android (#14618) : gardés, jugés, appliqués une fois. Jumeau de `E2EESignalAuthorityTests` (iOS). */
class E2eeSignalInboxTest {
    private val alice = "64f0c0ffee0000000000aaaa"
    private val bob = "64f0c0ffee0000000000bbbb"
    private val conversation = "64f0c0ffee000000000c0001"
    private val elsewhere = "64f0c0ffee000000000c0002"

    private fun signal(action: E2eeSignalAction) = E2eeSignal(conversation, 2L, null, null, action)

    private suspend fun E2eeTestDevice.relay(action: E2eeSignalAction, to: String): String =
        sealer.sealAndDeliver(signal(action), to) { session.send(conversation, to, LibsignalSendRequest.of("cid_${action.kind}", it)) }

    private fun received(action: E2eeSignalAction, from: String = bob) =
        E2eeReceivedSignal("s1", conversation, from, 1, signal(action), storedAt = 10L)

    private fun readable(author: String, inConversation: String = conversation) =
        E2eePlaintextEntry.Readable(E2eeContent.compose("bonjour", null, null, inConversation, "cid_1", 1L), author)

    private fun verdict(action: E2eeSignalAction, target: E2eePlaintextEntry?, from: String = bob, row: String? = null) =
        E2eeSignalAuthority.verdict(received(action, from), alice, target) { row }

    // La boîte

    @Test
    fun aSignal_isKeptWithItsAuthenticatedSender_andSettledOnce() = runTest {
        val server = FakeE2eeServer()
        val a = E2eeTestDevice(server, alice).enroll()
        val b = E2eeTestDevice(server, bob).enroll()
        b.relay(E2eeSignalAction.Reaction("m1", "❤️", removed = false), to = alice)
        a.opener.catchUp()
        val inbox = E2eeSignalInbox(a.vault, alice)

        val pending = inbox.pending().single()
        inbox.settle(listOf(pending.signalId), nowMillis = 100L)

        assertThat(pending.senderUserId).isEqualTo(bob)
        assertThat(pending.senderDeviceId).isEqualTo(b.enrolled.device.deviceId)
        assertThat(pending.signal.action).isEqualTo(E2eeSignalAction.Reaction("m1", "❤️", removed = false))
        assertThat(inbox.pending()).isEmpty()
    }

    @Test
    fun theWire_neverShowsWhatASignalIs() = runTest {
        val server = FakeE2eeServer()
        E2eeTestDevice(server, alice).enroll()
        val b = E2eeTestDevice(server, bob).enroll()

        b.relay(E2eeSignalAction.Reaction("cible-secrete", "❤️", removed = false), to = alice)

        assertThat(server.wireLog.filter { "cible-secrete" in it || "❤️" in it }).isEmpty()
    }

    @Test
    fun theInboxOfAnotherAccount_isSilent() = runTest {
        val server = FakeE2eeServer()
        val a = E2eeTestDevice(server, alice).enroll()
        E2eeTestDevice(server, bob).enroll().relay(E2eeSignalAction.Typing(active = true), to = alice)
        a.opener.catchUp()

        assertThat(E2eeSignalInbox(a.vault, bob).pending()).isEmpty()
        assertThat(E2eeSignalInbox(a.vault, alice).pending()).hasSize(1)
    }

    // La loi

    @Test
    fun aReaction_appliesToAKnownMessageOfTheConversation_only() {
        val love = E2eeSignalAction.Reaction("m1", "❤️", removed = false)

        assertThat(verdict(love, readable(alice))).isEqualTo(E2eeSignalVerdict.Apply)
        assertThat(verdict(love, null)).isEqualTo(E2eeSignalVerdict.AwaitTarget)
        assertThat(verdict(love, null, row = conversation)).isEqualTo(E2eeSignalVerdict.Apply)
        assertThat(verdict(love, readable(alice, inConversation = elsewhere))).isEqualTo(E2eeSignalVerdict.Reject(E2eeSignalRejection.TARGET_ELSEWHERE))
        assertThat(verdict(love, readable(alice), row = elsewhere)).isEqualTo(E2eeSignalVerdict.Reject(E2eeSignalRejection.TARGET_ELSEWHERE))
    }

    @Test
    fun anOversizedOrBrokenEmoji_isRefused() {
        val malformed = E2eeSignalVerdict.Reject(E2eeSignalRejection.MALFORMED)

        assertThat(verdict(E2eeSignalAction.Reaction("m1", "", removed = false), readable(alice))).isEqualTo(malformed)
        assertThat(verdict(E2eeSignalAction.Reaction("m1", "❤️\n", removed = false), readable(alice))).isEqualTo(malformed)
        assertThat(verdict(E2eeSignalAction.Reaction("m1", "x".repeat(65), removed = false), readable(alice))).isEqualTo(malformed)
    }

    @Test
    fun onlyTheAuthor_editsOrDeletesForEveryone() {
        val notAuthor = E2eeSignalVerdict.Reject(E2eeSignalRejection.NOT_AUTHOR)

        listOf(E2eeSignalAction.DeleteForEveryone("m1"), E2eeSignalAction.Edit("m1", "autre", null)).forEach { action ->
            assertThat(verdict(action, readable(bob))).isEqualTo(E2eeSignalVerdict.Apply)
            assertThat(verdict(action, readable(alice))).isEqualTo(notAuthor)
            assertThat(verdict(action, E2eePlaintextEntry.Undecryptable, row = conversation)).isEqualTo(notAuthor)
            assertThat(verdict(action, null)).isEqualTo(E2eeSignalVerdict.AwaitTarget)
        }
    }

    @Test
    fun aViewOnce_isConsumedByMyOwnDevicesOnly() {
        val opened = E2eeSignalAction.ViewOnceOpened("m1")

        assertThat(verdict(opened, readable(bob), from = bob)).isEqualTo(E2eeSignalVerdict.Reject(E2eeSignalRejection.NOT_OWN_DEVICE))
        assertThat(verdict(opened, readable(bob), from = alice)).isEqualTo(E2eeSignalVerdict.Apply)
    }

    @Test
    fun myOwnTyping_isNotShownToMe_andAFutureActionIsNeverApplied() {
        assertThat(verdict(E2eeSignalAction.Typing(true), null, from = alice)).isEqualTo(E2eeSignalVerdict.Reject(E2eeSignalRejection.OWN_ECHO))
        assertThat(verdict(E2eeSignalAction.Typing(true), null, from = bob)).isEqualTo(E2eeSignalVerdict.Apply)
        assertThat(verdict(E2eeSignalAction.Unknown("later"), null)).isEqualTo(E2eeSignalVerdict.Reject(E2eeSignalRejection.UNSUPPORTED))
    }
}
