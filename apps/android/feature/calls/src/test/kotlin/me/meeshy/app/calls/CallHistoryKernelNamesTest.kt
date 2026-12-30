package me.meeshy.app.calls

import com.google.common.truth.Truth.assertThat
import io.mockk.every
import io.mockk.mockk
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.setMain
import me.meeshy.sdk.cache.CacheResult
import me.meeshy.sdk.call.CallHistoryRepository
import me.meeshy.sdk.model.call.CallHistoryParticipant
import me.meeshy.sdk.model.call.CallHistoryPeer
import me.meeshy.sdk.model.call.CallRecord
import org.junit.After
import org.junit.Before
import org.junit.Test

/** #26800 — le journal d'appels se lit sans le code du Kernel : il ne nomme pas ce que le Kernel range. */
@OptIn(ExperimentalCoroutinesApi::class)
class CallHistoryKernelNamesTest {

    private val repository: CallHistoryRepository = mockk(relaxed = true)
    private val locks = kernelLocks()

    @Before
    fun setUp() = Dispatchers.setMain(UnconfinedTestDispatcher())

    @After
    fun tearDown() = Dispatchers.resetMain()

    private fun record(callId: String, conversationId: String) = CallRecord(
        callId = callId,
        conversationId = conversationId,
        conversationType = "direct",
        conversationTitle = "Famille",
        conversationAvatar = "https://meeshy.me/a.jpg",
        mode = "p2p",
        status = "ended",
        direction = "missed",
        isVideo = true,
        startedAt = "2026-07-01T10:00:00Z",
        durationSec = 30,
        peer = CallHistoryPeer(userId = "u-$callId", username = "alice", displayName = "Alice", phoneNumber = "+33600000000"),
        participants = listOf(CallHistoryParticipant(displayName = "Bob")),
    )

    private val ranged = record("k", "ranged")
    private val coded = record("c", "coded")
    private val open = record("o", "open")

    private fun viewModel(): CallHistoryViewModel {
        val stream = CacheResult.Fresh(listOf(ranged, coded, open), 0L)
        every { repository.historyStream(any(), any()) } returns flowOf(stream)
        every { repository.journalStream(any(), any(), any(), any()) } returns flowOf(stream)
        return CallHistoryViewModel(repository, callNames(locks))
    }

    @Test
    fun `l appel d un chat range garde sa place, son heure et sa duree, et perd tout ce qui le nomme`() {
        val shown = viewModel().state.value.records
        assertThat(shown.map { it.callId }).containsExactly("k", "c", "o").inOrder()
        val line = shown.first()
        assertThat(line.displayName).isEqualTo(NEUTRAL)
        assertThat(line.avatarUrl).isNull()
        assertThat(line.participants).isEmpty()
        assertThat(line.peer).isNull()
        assertThat(line.isMissed).isTrue()
        assertThat(line.startedAt).isEqualTo(ranged.startedAt)
        assertThat(line.durationSec).isEqualTo(30)
        assertThat(shown[1]).isEqualTo(coded)
    }

    @Test
    fun `aucune recherche ne trouve l appel d un chat range, ni par son nom ni par le nom neutre`() {
        val vm = viewModel()
        vm.setSearchQuery("alice")
        assertThat(vm.state.value.records.map { it.callId }).containsExactly("c", "o")
        vm.setSearchQuery("protégée")
        assertThat(vm.state.value.records).isEmpty()
        vm.setSearchQuery("")
        assertThat(vm.state.value.records.first().displayName).isEqualTo(NEUTRAL)
    }

    @Test
    fun `un chat range pendant que le journal est ouvert perd son nom aussitot, sa fiche aussi`() {
        val vm = viewModel()
        locks.setLock("open", "2222")
        check(locks.moveToKernel("open"))
        assertThat(vm.state.value.records.last().displayName).isEqualTo(NEUTRAL)
        assertThat(vm.shown(open).peer).isNull()

        locks.removeLock("open")
        assertThat(vm.state.value.records.last().displayName).isEqualTo("Alice")
    }
}
