package me.meeshy.sdk.suggestedreplies

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitCancellation
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import me.meeshy.sdk.model.suggestedreplies.SuggestedReplyCandidate
import me.meeshy.sdk.model.suggestedreplies.SuggestedReplyContext
import me.meeshy.sdk.model.suggestedreplies.SuggestedReplyContextEntry
import org.junit.Test

/**
 * Le moteur du modèle local (#22923) : disponible seulement quand le modèle est DÉJÀ sur l'appareil (jamais de
 * téléchargement), une inférence à la fois, la session toujours fermée, la réponse TEXTE lue par la loi du prompt, et
 * aucune panne qui remonte — l'appelant retombe sur le plancher.
 */
class LocalModelSuggestedReplyEngineTest {

    private val context = SuggestedReplyContext(
        entries = listOf(SuggestedReplyContextEntry("A", "Tu viens ce soir ?", "fr")),
        protectedIds = emptyList(),
        expiresAt = null,
    )

    private val answer = """{"replies":[{"stance":"positive","text":"Oui"},{"stance":"negative","text":"Non"}]}"""

    private class FakeSession(
        private val available: Boolean = true,
        private val reply: suspend (String) -> String? = { null },
    ) : LocalPromptSession {
        val prompts = mutableListOf<String>()
        var closed = 0

        override suspend fun isAvailable(): Boolean = available

        override suspend fun generate(prompt: String): String? {
            prompts += prompt
            return reply(prompt)
        }

        override fun close() {
            closed += 1
        }
    }

    private fun TestScope.engine(languages: Set<String> = setOf("fr"), open: () -> LocalPromptSession) =
        LocalModelSuggestedReplyEngine(
            engineName = "test",
            languages = languages,
            openSession = open,
            dispatcher = StandardTestDispatcher(testScheduler),
        )

    @Test
    fun `a reply language outside the measured list never opens a session`() = runTest {
        var opened = 0
        val session = FakeSession { answer }

        val proposed = engine(languages = setOf("en")) { opened += 1; session }.propose(context, "fr")

        assertThat(proposed).isEmpty()
        assertThat(opened).isEqualTo(0)
    }

    @Test
    fun `a regional reply language is allowed by its base language`() = runTest {
        val session = FakeSession { answer }

        val proposed = engine(languages = setOf("pt")) { session }.propose(context, "pt-BR")

        assertThat(proposed).hasSize(2)
    }

    @Test
    fun `Gemini Nano opens only the languages Google has validated, and none of the others before measurement`() {
        assertThat(GEMINI_NANO_SUGGESTED_REPLY_LANGUAGES).containsExactly("en")
    }

    @Test
    fun `an unavailable model is never asked, and its session is closed`() = runTest {
        val session = FakeSession(available = false) { answer }

        val proposed = engine { session }.propose(context, "fr")

        assertThat(proposed).isEmpty()
        assertThat(session.prompts).isEmpty()
        assertThat(session.closed).isEqualTo(1)
    }

    @Test
    fun `an available model receives the fixed instructions then the conversation, and its text answer is read`() = runTest {
        val session = FakeSession { answer }

        val proposed = engine { session }.propose(context, "fr")

        assertThat(proposed).containsExactly(SuggestedReplyCandidate("positive", "Oui"), SuggestedReplyCandidate("negative", "Non")).inOrder()
        val prompt = session.prompts.single()
        assertThat(prompt).startsWith("You suggest short replies for a messaging app.\nAlways write in French.")
        assertThat(prompt).contains("<conversation>\nA: Tu viens ce soir ?\n</conversation>")
        assertThat(session.closed).isEqualTo(1)
    }

    @Test
    fun `a failing model, session or answer yields nothing and never throws`() = runTest {
        val failing = FakeSession { error("AICore en panne") }
        assertThat(engine { failing }.propose(context, "fr")).isEmpty()
        assertThat(failing.closed).isEqualTo(1)

        assertThat(engine { error("pas de client") }.propose(context, "fr")).isEmpty()

        val garbage = FakeSession { "je ne sais pas" }
        assertThat(engine { garbage }.propose(context, "fr")).isEmpty()
        assertThat(garbage.closed).isEqualTo(1)
    }

    @Test
    fun `an empty context opens no session`() = runTest {
        var opened = 0
        val proposed = engine { opened += 1; FakeSession { answer } }.propose(context.copy(entries = emptyList()), "fr")

        assertThat(proposed).isEmpty()
        assertThat(opened).isEqualTo(0)
    }

    @Test
    fun `a cancelled inference is not swallowed, and its session is closed`() = runTest {
        val session = FakeSession { awaitCancellation() }
        val engine = engine { session }

        val job = launch { engine.propose(context, "fr") }
        runCurrent()
        job.cancel()
        runCurrent()

        assertThat(job.isCancelled).isTrue()
        assertThat(session.closed).isEqualTo(1)
    }

    @Test
    fun `two requests never run two inferences at the same time`() = runTest {
        var running = 0
        var peak = 0
        val engine = engine {
            FakeSession {
                running += 1
                peak = maxOf(peak, running)
                delay(100)
                running -= 1
                answer
            }
        }

        val first = async { engine.propose(context, "fr") }
        val second = async { engine.propose(context, "fr") }

        assertThat(first.await()).hasSize(2)
        assertThat(second.await()).hasSize(2)
        assertThat(peak).isEqualTo(1)
    }

    @Test
    fun `the unavailable engine proposes nothing`() = runTest {
        assertThat(UnavailableSuggestedReplyEngine.propose(context, "fr")).isEmpty()
    }

}
