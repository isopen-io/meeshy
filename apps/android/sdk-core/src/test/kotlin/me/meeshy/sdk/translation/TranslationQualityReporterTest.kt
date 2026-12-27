package me.meeshy.sdk.translation

import app.cash.turbine.test
import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.runTest
import me.meeshy.sdk.net.api.TranslationQualityReportBody
import me.meeshy.sdk.translation.TranslationDisplay.ContentKind
import org.junit.Test

/** Ce qu'on fait d'une traduction se compte par paire de langues, sans contenu (#26319). */
@OptIn(ExperimentalCoroutinesApi::class)
class TranslationQualityReporterTest {
    private val sent = mutableListOf<TranslationQualityReportBody>()

    private fun TestScope.sut(fails: Boolean = false) = TranslationQualityReporter(TestScope(UnconfinedTestDispatcher(testScheduler))) {
        if (fails) error("réseau")
        sent += it
    }

    @Test
    fun `reporting twice counts once and thanks each time`() = runTest {
        val sut = sut()
        sut.thanks.test {
            repeat(2) {
                sut.reportIncorrect(TranslationReading("m1", ContentKind.MESSAGE, null, "fr"))
                awaitItem()
            }
        }
        assertThat(sent).containsExactly(TranslationQualityReportBody("incorrect", null, "fr", "meeshy", "message"))
    }

    @Test
    fun `a requested version, the same language and a dead network say nothing`() = runTest {
        sut().note("m1", ContentKind.MESSAGE, "en", from = null, to = "fr", isThere = false)
        sut().note("m1", ContentKind.MESSAGE, "en", from = "fr", to = "fr", isThere = true)
        sut().note("m1", ContentKind.MESSAGE, "en", from = null, to = "en", isThere = true)
        sut(fails = true).note("m1", ContentKind.MESSAGE, "en", from = null, to = "fr", isThere = true)
        assertThat(sent).isEmpty()
    }

    @Test
    fun `going from one translation to another counts the new one`() = runTest {
        sut().note("m1", ContentKind.VOICE, "en", from = "fr", to = "es", isThere = true)
        assertThat(sent).containsExactly(TranslationQualityReportBody("shown", "en", "es", "meeshy", "voice"))
    }
}
