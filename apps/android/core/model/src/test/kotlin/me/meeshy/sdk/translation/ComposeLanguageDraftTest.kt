package me.meeshy.sdk.translation

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.runTest
import me.meeshy.sdk.lang.LanguageIdentification
import me.meeshy.sdk.lang.LanguageIdentifying
import me.meeshy.sdk.model.ComposerLanguage
import me.meeshy.sdk.translation.ComposeLanguagePrompt.Wording
import org.junit.Test

/** La question « Ce message semble être en anglais. » (#26317) : posée à l'envoi, une fois, sans jamais retenir un envoi. */
@OptIn(ExperimentalCoroutinesApi::class)
class ComposeLanguageDraftTest {

    private val english = "Hello there my dear friend"
    private val interfaceLanguage = ComposerLanguage.current()
    private val other = if (interfaceLanguage == "en") "es" else "en"

    /** Un champ : son envoi passe par la retenue, [sent] garde ce qui part et sa langue. */
    private inner class Field(scope: TestScope, identifier: LanguageIdentifying, val text: String = english) {
        val draft = ComposeLanguageDraft(scope, identifier, Wording.MESSAGE)
        val sent = mutableListOf<String>()

        fun send() {
            if (draft.holds(text, ::send)) return
            sent += draft.state.value.code
            draft.sent()
        }
    }

    private fun hears(code: String, confidence: Double = 0.99) = LanguageIdentifying { LanguageIdentification(code, confidence) }

    @Test
    fun `another language recognised with confidence holds the send and asks`() = runTest {
        val field = Field(this, hears(other))

        field.send()
        advanceUntilIdle()

        assertThat(field.sent).isEmpty()
        assertThat(field.draft.state.value.question).isEqualTo(ComposeLanguagePrompt(other, interfaceLanguage, Wording.MESSAGE))
    }

    @Test
    fun `the answer decides the language of this draft, then the interface language comes back`() = runTest {
        val field = Field(this, hears(other))
        field.send()
        advanceUntilIdle()

        field.draft.answer(other)
        field.send()

        assertThat(field.sent).containsExactly(other)
        assertThat(field.draft.state.value.question).isNull()
        assertThat(field.draft.state.value.code).isEqualTo(interfaceLanguage)
    }

    @Test
    fun `keeping the interface language sends in it`() = runTest {
        val field = Field(this, hears(other))
        field.send()
        advanceUntilIdle()

        field.draft.answer(interfaceLanguage)
        field.send()

        assertThat(field.sent).containsExactly(interfaceLanguage)
    }

    @Test
    fun `closing the question sends nothing, and the next send asks again`() = runTest {
        val field = Field(this, hears(other))
        field.send()
        advanceUntilIdle()

        field.draft.close()
        assertThat(field.sent).isEmpty()
        assertThat(field.draft.state.value.question).isNull()

        field.send()
        advanceUntilIdle()
        assertThat(field.draft.state.value.question).isNotNull()
    }

    @Test
    fun `a doubtful reading, the same language or a short word send at once`() = runTest {
        val fields = listOf(Field(this, hears(other, 0.5)), Field(this, hears(interfaceLanguage)), Field(this, hears(other), text = "ok"))

        fields.forEach { it.send() }
        advanceUntilIdle()

        fields.forEach { assertThat(it.sent).containsExactly(interfaceLanguage) }
    }

    @Test
    fun `a language picked by hand is never questioned`() = runTest {
        val field = Field(this, hears(other))
        field.draft.pick("de")

        field.send()

        assertThat(field.sent).containsExactly("de")
    }

    @Test
    fun `a restored draft speaks its language, and may still be questioned`() = runTest {
        val field = Field(this, hears(other))
        field.draft.restored("de")

        field.send()
        advanceUntilIdle()

        assertThat(field.draft.state.value.question?.declared).isEqualTo("de")
    }

    @Test
    fun `an identifier that fails, sleeps or is missing never holds a send`() = runTest {
        val failing = Field(this, LanguageIdentifying { error("model") })
        val sleeping = Field(this, LanguageIdentifying { CompletableDeferred<LanguageIdentification>().await() })
        val missing = Field(this, LanguageIdentifying.Unavailable)

        missing.send()
        assertThat(missing.sent).hasSize(1)
        failing.send()
        sleeping.send()
        advanceUntilIdle()

        assertThat(failing.sent).hasSize(1)
        assertThat(sleeping.sent).hasSize(1)
    }

    @Test
    fun `a second tap while the text is read sends once`() = runTest {
        val field = Field(this, hears(interfaceLanguage))

        field.send()
        field.send()
        advanceUntilIdle()

        assertThat(field.sent).hasSize(1)
    }
}
