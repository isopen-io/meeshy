package me.meeshy.app.chat

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.test.setMain
import me.meeshy.sdk.e2ee.libsignal.PeerSafetyNumbers
import me.meeshy.sdk.model.e2ee.PeerVerificationStanding
import me.meeshy.sdk.model.e2ee.SafetyNumber
import me.meeshy.sdk.model.e2ee.SafetyNumberLoad
import me.meeshy.sdk.model.e2ee.SafetyNumberScan
import me.meeshy.sdk.model.e2ee.SafetyNumberScanNotice
import me.meeshy.sdk.model.e2ee.SafetyNumberVerdict
import org.junit.After
import org.junit.Before
import org.junit.Test

/** L'écran du numéro de sécurité (#24451) : il suit le coffre, et rien n'y est vérifié sans un code lu qui correspond. */
@OptIn(ExperimentalCoroutinesApi::class)
class SafetyNumberVerificationViewModelTest {

    private val dispatcher = StandardTestDispatcher()

    @Before
    fun setUp() = Dispatchers.setMain(dispatcher)

    @After
    fun tearDown() = Dispatchers.resetMain()

    private class FakeNumbers(initial: List<SafetyNumber>?) : PeerSafetyNumbers {
        val served = MutableStateFlow(initial)
        val followed = mutableListOf<String>()
        val compared = mutableListOf<Pair<String, String>>()
        var answer: CompletableDeferred<SafetyNumberScan?> = CompletableDeferred()

        override fun numbers(peerUserId: String): Flow<List<SafetyNumber>?> {
            followed += peerUserId
            return served
        }

        override suspend fun verify(peerUserId: String, qrPayload: String): SafetyNumberScan? {
            compared += peerUserId to qrPayload
            return answer.await()
        }
    }

    private fun number(deviceId: Int, verifiedAt: Long? = null) = SafetyNumber(
        deviceId = deviceId,
        identityKey = "key$deviceId",
        displayable = "0".repeat(60),
        qrPayload = "meeshy-safety-number:v1:AA",
        verifiedAt = verifiedAt,
    )

    @Test
    fun `the screen loads until the vault answers, then shows its numbers unverified`() = runTest {
        val numbers = FakeNumbers(listOf(number(1)))
        val model = SafetyNumberVerificationViewModel(numbers)
        assertThat(model.screen.value.load).isEqualTo(SafetyNumberLoad.LOADING)

        model.follow("peer")
        advanceUntilIdle()

        assertThat(model.screen.value.load).isEqualTo(SafetyNumberLoad.LOADED)
        assertThat(model.screen.value.standing).isEqualTo(PeerVerificationStanding.UNVERIFIED)
        assertThat(numbers.followed).containsExactly("peer")
    }

    @Test
    fun `a vault that cannot answer says unavailable and reads no code`() = runTest {
        val numbers = FakeNumbers(null)
        val model = SafetyNumberVerificationViewModel(numbers)
        model.follow("peer")
        advanceUntilIdle()

        model.scanned("meeshy-safety-number:v1:AA")
        advanceUntilIdle()

        assertThat(model.screen.value.load).isEqualTo(SafetyNumberLoad.UNAVAILABLE)
        assertThat(numbers.compared).isEmpty()
    }

    @Test
    fun `a matching scan is said, and verified only once the vault serves the mark`() = runTest {
        val numbers = FakeNumbers(listOf(number(1)))
        val model = SafetyNumberVerificationViewModel(numbers)
        model.follow("peer")
        advanceUntilIdle()

        model.scanned("code")
        advanceUntilIdle()
        assertThat(model.screen.value.isComparing).isTrue()
        numbers.answer.complete(SafetyNumberScan(SafetyNumberVerdict.MATCH, 1))
        advanceUntilIdle()

        assertThat(numbers.compared).containsExactly("peer" to "code")
        assertThat(model.screen.value.notice).isEqualTo(SafetyNumberScanNotice.VERIFIED)
        assertThat(model.screen.value.standing).isEqualTo(PeerVerificationStanding.UNVERIFIED)

        numbers.served.value = listOf(number(1, verifiedAt = 42L))
        advanceUntilIdle()
        assertThat(model.screen.value.standing).isEqualTo(PeerVerificationStanding.VERIFIED)
    }

    @Test
    fun `a code read during a comparison or under a shown result is not read`() = runTest {
        val numbers = FakeNumbers(listOf(number(1)))
        val model = SafetyNumberVerificationViewModel(numbers)
        model.follow("peer")
        advanceUntilIdle()

        model.scanned("first")
        model.scanned("second")
        advanceUntilIdle()
        numbers.answer.complete(SafetyNumberScan(SafetyNumberVerdict.MISMATCH, null))
        advanceUntilIdle()
        model.scanned("third")
        advanceUntilIdle()

        assertThat(numbers.compared).containsExactly("peer" to "first")
        assertThat(model.screen.value.notice).isEqualTo(SafetyNumberScanNotice.DIFFERENT)

        model.dismissNotice()
        numbers.answer = CompletableDeferred<SafetyNumberScan?>().apply { complete(null) }
        model.scanned("fourth")
        advanceUntilIdle()
        assertThat(numbers.compared).containsExactly("peer" to "first", "peer" to "fourth").inOrder()
        assertThat(model.screen.value.notice).isEqualTo(SafetyNumberScanNotice.FAILED)
    }

    @Test
    fun `following the same contact again does not start over, another contact does`() = runTest {
        val numbers = FakeNumbers(listOf(number(1)))
        val model = SafetyNumberVerificationViewModel(numbers)
        model.follow("peer")
        model.follow("peer")
        advanceUntilIdle()
        assertThat(numbers.followed).containsExactly("peer")

        model.follow("other")
        assertThat(model.screen.value.load).isEqualTo(SafetyNumberLoad.LOADING)
        advanceUntilIdle()
        assertThat(numbers.followed).containsExactly("peer", "other").inOrder()
    }
}
