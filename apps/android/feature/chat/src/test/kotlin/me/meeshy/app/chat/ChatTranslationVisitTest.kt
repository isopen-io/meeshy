package me.meeshy.app.chat

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.currentTime
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import me.meeshy.app.chat.ChatTranslationVisit.Gesture
import me.meeshy.sdk.model.conversationoptions.ConversationTranslationChoice
import me.meeshy.sdk.translation.ConversationTranslationOffer
import me.meeshy.sdk.translation.TranslationDisplay
import me.meeshy.sdk.translation.TranslationDisplaySettings
import me.meeshy.sdk.translation.TranslationEngineDecision
import org.junit.Test

/** L'offre de tout traduire pendant une visite du fil (#26427). Jumeau de `ConversationTranslationVisitTests` (iOS). */
@OptIn(ExperimentalCoroutinesApi::class)
class ChatTranslationVisitTest {

    private class FakePort : ChatTranslationVisit.Port {
        var settings = TranslationDisplaySettings.Settings()
        var shown = false
        var accepts = true
        val written = mutableListOf<ConversationTranslationChoice>()

        override fun settings() = settings
        override fun wasShown() = shown
        override fun remember() {
            shown = true
        }
        override suspend fun write(choice: ConversationTranslationChoice): Boolean {
            written += choice
            return accepts
        }
    }

    private val port = FakePort()
    private val meeshy = TranslationEngineDecision.Meeshy

    private fun TestScope.visit(onScreen: Boolean = true) =
        ChatTranslationVisit(backgroundScope, port, nowMillis = { currentTime }).apply { placeIs(onScreen) }

    private fun ChatTranslationVisit.translateTwoSuites() {
        translated(listOf("a1", "a2"), meeshy)
        translated(listOf("b1"), meeshy)
    }

    @Test
    fun `the offer appears at the second suite, once, and never for two messages of the same one`() = runTest {
        val visit = visit()
        visit.translated(listOf("a1", "a2"), meeshy)
        visit.translated(listOf("a0", "a1", "a2"), meeshy)
        assertThat(visit.offer.value).isEqualTo(ConversationTranslationOffer.None)

        visit.translated(listOf("b1"), meeshy)
        assertThat(visit.offer.value).isEqualTo(ConversationTranslationOffer.Offer)
        assertThat(port.shown).isTrue()

        visit.tell(Gesture.CLOSED)
        visit.translated(listOf("c1"), meeshy)
        assertThat(visit.offer.value).isEqualTo(ConversationTranslationOffer.None)
    }

    @Test
    fun `without a band to show it, the occasion passes without being used up`() = runTest {
        val visit = visit(onScreen = false)
        visit.translateTwoSuites()
        assertThat(port.shown).isFalse()

        visit.placeIs(onScreen = true)
        visit.translated(listOf("b1"), meeshy)
        assertThat(visit.offer.value).isEqualTo(ConversationTranslationOffer.Offer)
    }

    @Test
    fun `turning it on writes the setting, confirms five seconds, then leaves`() = runTest {
        val visit = visit()
        visit.translateTwoSuites()
        visit.tell(Gesture.ACTIVATE)
        runCurrent()
        assertThat(port.written).containsExactly(ConversationTranslationChoice.TRANSLATED)
        assertThat(visit.offer.value).isInstanceOf(ConversationTranslationOffer.Confirmation::class.java)

        advanceTimeBy(ConversationTranslationOffer.CONFIRMATION_MS + 1)
        assertThat(visit.offer.value).isEqualTo(ConversationTranslationOffer.None)
        assertThat(port.written).hasSize(1)
    }

    @Test
    fun `undo gives the general setting back, and the second tap of a double tap does not undo`() = runTest {
        val visit = visit()
        visit.translateTwoSuites()
        visit.tell(Gesture.ACTIVATE)
        visit.tell(Gesture.UNDO)
        runCurrent()
        assertThat(port.written).containsExactly(ConversationTranslationChoice.TRANSLATED)

        advanceTimeBy(1_000)
        visit.tell(Gesture.UNDO)
        runCurrent()
        assertThat(port.written).containsExactly(ConversationTranslationChoice.TRANSLATED, ConversationTranslationChoice.INHERIT).inOrder()
        assertThat(visit.offer.value).isEqualTo(ConversationTranslationOffer.None)
    }

    @Test
    fun `writing, sending or a setting made elsewhere take the offer away`() = runTest {
        listOf(Gesture.TYPED, Gesture.SENT).forEach { gesture ->
            port.shown = false
            val visit = visit()
            visit.translateTwoSuites()
            visit.tell(gesture)
            assertThat(visit.offer.value).isEqualTo(ConversationTranslationOffer.None)
        }
        port.shown = false
        val visit = visit()
        visit.translateTwoSuites()
        port.settings = TranslationDisplaySettings.Settings(conversation = TranslationDisplay.Setting.ORIGINAL)
        visit.settingsChanged()
        assertThat(visit.offer.value).isEqualTo(ConversationTranslationOffer.None)
    }

    @Test
    fun `a setting that could not be written takes its confirmation away`() = runTest {
        port.accepts = false
        val visit = visit()
        visit.translateTwoSuites()
        visit.tell(Gesture.ACTIVATE)
        runCurrent()
        assertThat(visit.offer.value).isEqualTo(ConversationTranslationOffer.None)
    }

    @Test
    fun `the offer is announced once, then its confirmation once`() = runTest {
        val visit = visit()
        visit.translateTwoSuites()
        assertThat(visit.takesAnnouncement()).isTrue()
        assertThat(visit.takesAnnouncement()).isFalse()
        visit.tell(Gesture.ACTIVATE)
        assertThat(visit.takesAnnouncement()).isTrue()
    }
}
