package me.meeshy.app.calls

import androidx.test.core.app.ApplicationProvider
import com.google.common.truth.Truth.assertThat
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** La date de la dernière demande survit au processus, et une absence se lit comme une absence, jamais comme 0. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class PrefsCallFeedbackLedgerTest {
    private fun ledger() = PrefsCallFeedbackLedger(ApplicationProvider.getApplicationContext())

    @Test
    fun `a device never asked has no last prompt`() {
        assertThat(ledger().lastPromptAtMs()).isNull()
    }

    @Test
    fun `the recorded prompt is read back by a fresh ledger`() {
        ledger().recordPrompt(1_700_000_000_000L)
        assertThat(ledger().lastPromptAtMs()).isEqualTo(1_700_000_000_000L)
    }
}
