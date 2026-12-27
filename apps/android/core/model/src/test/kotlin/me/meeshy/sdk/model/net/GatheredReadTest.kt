package me.meeshy.sdk.model.net

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runTest
import org.junit.Test

/** #26646 — les sections d'un même écran ne font qu'une lecture. */
@OptIn(ExperimentalCoroutinesApi::class)
class GatheredReadTest {

    private val asked = mutableListOf<Pair<String, Set<Int>>>()

    private fun TestScope.gathered(answer: (Int) -> String? = { "part $it" }) =
        GatheredRead<String, Int, String>(backgroundScope) { key, parts ->
            asked += key to parts
            parts.mapNotNull { part -> answer(part)?.let { part to it } }.toMap()
        }

    @Test
    fun `des parts demandees ensemble partent en une lecture, chacune recoit la sienne`() = runTest {
        val read = gathered()

        val answers = listOf(1, 2, 3).map { async { read.ask("u1", it) } }.awaitAll()

        assertThat(answers).containsExactly("part 1", "part 2", "part 3").inOrder()
        assertThat(asked).containsExactly("u1" to setOf(1, 2, 3))
    }

    @Test
    fun `une part qui manque a la reponse vaut rien`() = runTest {
        val read = gathered { part -> "part $part".takeIf { part == 1 } }

        assertThat(listOf(1, 2).map { async { read.ask("u1", it) } }.awaitAll()).containsExactly("part 1", null).inOrder()
    }

    @Test
    fun `deux cles ne se melangent pas, et la demande suivante repart`() = runTest {
        val read = gathered()

        listOf(async { read.ask("u1", 1) }, async { read.ask("u2", 1) }).awaitAll()
        read.ask("u1", 1)

        assertThat(asked).containsExactly("u1" to setOf(1), "u2" to setOf(1), "u1" to setOf(1))
    }

    @Test
    fun `une section qui part n'emporte pas la reponse des autres`() = runTest {
        val read = gathered()
        val first = async { read.ask("u1", 1) }
        val second = async { read.ask("u1", 2) }
        advanceTimeBy(1)

        first.cancel()

        assertThat(second.await()).isEqualTo("part 2")
    }
}
