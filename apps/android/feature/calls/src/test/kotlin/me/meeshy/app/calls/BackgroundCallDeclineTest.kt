package me.meeshy.app.calls

import com.google.common.truth.Truth.assertThat
import io.mockk.coEvery
import io.mockk.coVerify
import io.mockk.every
import io.mockk.mockk
import io.mockk.verify
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.awaitCancellation
import kotlinx.coroutines.test.currentTime
import kotlinx.coroutines.test.runTest
import me.meeshy.sdk.call.CallRecordsRepository
import me.meeshy.sdk.model.call.ActiveCallSession
import me.meeshy.sdk.net.ApiError
import me.meeshy.sdk.net.NetworkResult
import me.meeshy.sdk.socket.CallSignalManager
import org.junit.Test

/** « Refuser » depuis la notification, sans socket : l'appelant le sait tout de suite, et une seule fois (#26647). */
@OptIn(ExperimentalCoroutinesApi::class)
class BackgroundCallDeclineTest {

    private var connected = false
    private val signals = mockk<CallSignalManager>(relaxed = true) {
        every { isSocketConnected } answers { connected }
        every { emitEndAcked(any(), any(), any()) } answers { thirdArg<(Boolean) -> Unit>().invoke(true) }
    }
    private val records = mockk<CallRecordsRepository>()
    private val ends = CallEndReconciler(signals)
    private val declines = BackgroundCallDecline(signals, ends, records)

    private suspend fun declinedFromTheNotification() {
        ends.decline("call-1")
        declines.deliver("call-1")
    }

    private fun theAppOpens() {
        connected = true
        ends.onSocketAuthenticated()
    }

    @Test
    fun `sans socket, le refus part par REST et ne repart pas a l'ouverture de l'app`() = runTest {
        coEvery { records.decline("call-1") } returns
            NetworkResult.Success(ActiveCallSession(id = "call-1", conversationId = "conv-1", mode = "p2p", status = "rejected"))

        declinedFromTheNotification()
        theAppOpens()

        coVerify(exactly = 1) { records.decline("call-1") }
        verify(exactly = 0) { signals.emitEndAcked(any(), any(), any()) }
        assertThat(ends.pending).isEmpty()
    }

    @Test
    fun `un refus que REST n'a pas porte reste du et part a l'ouverture de l'app`() = runTest {
        coEvery { records.decline("call-1") } returns NetworkResult.Failure(ApiError(message = "offline", code = "NETWORK"))

        declinedFromTheNotification()
        coVerify(exactly = 1) { records.decline("call-1") }
        theAppOpens()

        verify(exactly = 1) { signals.emitEndAcked("call-1", "rejected", any()) }
    }

    @Test
    fun `une passerelle qui tarde ne retient pas le recepteur, et le refus reste du`() = runTest {
        coEvery { records.decline("call-1") } coAnswers { awaitCancellation() }

        declinedFromTheNotification()

        assertThat(currentTime).isEqualTo(BackgroundCallDecline.BUDGET_MS)
        assertThat(ends.pending.map { it.reason }).containsExactly("rejected")
    }

    @Test
    fun `socket ouverte, le refus y part et aucune requete ne s'ajoute`() = runTest {
        connected = true

        declinedFromTheNotification()

        verify(exactly = 1) { signals.emitEndAcked("call-1", "rejected", any()) }
        coVerify(exactly = 0) { records.decline(any()) }
    }
}
