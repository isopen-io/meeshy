package me.meeshy.sdk.call

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.toList
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.runTest
import org.junit.Test

@OptIn(ExperimentalCoroutinesApi::class)
class CallMediaFaultFeedTest {

    @Test
    fun `a fault reaches the listener as a bounded reason`() = runTest(UnconfinedTestDispatcher()) {
        val feed = CallMediaFaultFeed()
        val heard = mutableListOf<String>()
        backgroundScope.launch { feed.faults.toList(heard) }

        feed.report("camera", "freezed")
        feed.report("camera", "x".repeat(300))

        assertThat(heard.first()).isEqualTo("camera: freezed")
        assertThat(heard.last()).hasLength(120)
    }

    @Test
    fun `a fault with no listener is dropped without failing the call`() {
        CallMediaFaultFeed().report("camera", "freezed")
    }
}
