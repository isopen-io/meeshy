package me.meeshy.sdk.translation

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.runTest
import me.meeshy.sdk.lang.LanguageIdentification
import me.meeshy.sdk.lang.LanguageIdentifying
import me.meeshy.sdk.model.ComposerLanguageState
import me.meeshy.sdk.translation.ComposeLanguagePrompt.Wording
import org.junit.Test

/**
 * Une conversation retient la dernière langue qu'on y a écrite, et ne la redemande plus à l'envoi (#26727) : la
 * question se pose contre la langue retenue, et sa réponse devient la langue retenue.
 */
@OptIn(ExperimentalCoroutinesApi::class)
class ComposeLanguageInConversationTest {

    private val french = "On se voit demain matin à la gare"
    private val english = "Hello there my dear friend"
    private val spanish = "Nos vemos mañana por la mañana"

    /** Le composeur d'une conversation : son envoi passe par la retenue, [sent] garde la langue de ce qui part. */
    private inner class Conversation(scope: TestScope, private val interfaceLanguage: String, remembered: String? = null) {
        var language = ComposerLanguageState(remembered = remembered)
        var question: ComposeLanguagePrompt? = null
        val sent = mutableListOf<String>()

        private val spoken = mapOf(french to "fr", english to "en", spanish to "es")
        private val identifier = LanguageIdentifying { text -> LanguageIdentification(spoken.getValue(text), 0.99) }
        private val hold = ComposeLanguageHold(scope, ComposeLanguageGate(identifier) { interfaceLanguage }, Wording.MESSAGE) { question = it }

        fun send(text: String) {
            if (hold.holds(text, language) { send(text) }) return
            sent += language.display(interfaceLanguage)
            language = language.afterSendingInConversation(text, interfaceLanguage)
        }

        fun answer(code: String, text: String) {
            hold.close()
            language = language.withAnswer(code)
            send(text)
        }
    }

    @Test
    fun `writing in the language the conversation remembers asks nothing, under another interface`() = runTest {
        val thread = Conversation(this, interfaceLanguage = "en", remembered = "fr")

        thread.send(french)
        advanceUntilIdle()

        assertThat(thread.question).isNull()
        assertThat(thread.sent).containsExactly("fr")
    }

    @Test
    fun `a third language is still asked, against the language the conversation remembers`() = runTest {
        val thread = Conversation(this, interfaceLanguage = "en", remembered = "fr")

        thread.send(spanish)
        advanceUntilIdle()

        assertThat(thread.sent).isEmpty()
        assertThat(thread.question).isEqualTo(ComposeLanguagePrompt("es", "fr", Wording.MESSAGE))
    }

    @Test
    fun `the answer becomes the language of the conversation, and is not asked again`() = runTest {
        val thread = Conversation(this, interfaceLanguage = "fr")
        thread.send(english)
        advanceUntilIdle()
        assertThat(thread.question).isEqualTo(ComposeLanguagePrompt("en", "fr", Wording.MESSAGE))

        thread.answer("en", english)
        thread.send(english)
        advanceUntilIdle()

        assertThat(thread.question).isNull()
        assertThat(thread.sent).containsExactly("en", "en").inOrder()
        assertThat(thread.language).isEqualTo(ComposerLanguageState(remembered = "en"))
    }

    @Test
    fun `keeping the declared language remembers it, and another language asks again on the next message`() = runTest {
        val thread = Conversation(this, interfaceLanguage = "fr")
        thread.send(english)
        advanceUntilIdle()

        thread.answer("fr", english)
        thread.send(english)
        advanceUntilIdle()

        assertThat(thread.sent).containsExactly("fr")
        assertThat(thread.language.remembered).isEqualTo("fr")
        assertThat(thread.question).isEqualTo(ComposeLanguagePrompt("en", "fr", Wording.MESSAGE))
    }

    @Test
    fun `a third language answered replaces the remembered one for the drafts that follow`() = runTest {
        val thread = Conversation(this, interfaceLanguage = "en", remembered = "fr")
        thread.send(spanish)
        advanceUntilIdle()

        thread.answer("es", spanish)
        thread.send(french)
        advanceUntilIdle()

        assertThat(thread.sent).containsExactly("es")
        assertThat(thread.question).isEqualTo(ComposeLanguagePrompt("fr", "es", Wording.MESSAGE))
    }
}
