package me.meeshy.app.calls

import app.cash.turbine.test
import com.google.common.truth.Truth.assertThat
import io.mockk.every
import io.mockk.mockk
import io.mockk.verify
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.test.setMain
import me.meeshy.sdk.call.CallRecordingController
import me.meeshy.sdk.model.call.CallRecordingRegime
import me.meeshy.sdk.model.call.CallRecordingState
import org.junit.After
import org.junit.Before
import org.junit.Test

/** #22294 — le panneau suit le régime que le contrôleur a lu, et l'ouvrir le fait relire. */
@OptIn(ExperimentalCoroutinesApi::class)
class CallRecordingViewModelRegimeTest {

    private val dispatcher = UnconfinedTestDispatcher()
    private val regime = MutableStateFlow(CallRecordingRegime.Unread)
    private val recording: CallRecordingController = mockk<CallRecordingController>(relaxed = true).also {
        every { it.state } returns MutableStateFlow(CallRecordingState())
        every { it.regime } returns regime
    }

    @Before
    fun setUp() {
        Dispatchers.setMain(dispatcher)
    }

    @After
    fun tearDown() {
        Dispatchers.resetMain()
    }

    @Test
    fun `the panel state follows the regime the controller read`() = runTest(dispatcher) {
        val viewModel = CallRecordingViewModel(recording)
        viewModel.state.test {
            assertThat(awaitItem().regime).isEqualTo(CallRecordingRegime.Unread)
            regime.value = CallRecordingRegime.Refused
            assertThat(awaitItem().regime).isEqualTo(CallRecordingRegime.Refused)
        }
    }

    @Test
    fun `opening the panel asks the controller to read the regime`() {
        CallRecordingViewModel(recording).onEvent(CallRecordingUiEvent.PanelOpened)

        verify(exactly = 1) { recording.verifyRegime() }
    }
}
