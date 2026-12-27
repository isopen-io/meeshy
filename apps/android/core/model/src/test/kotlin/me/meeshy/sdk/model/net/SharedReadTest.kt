package me.meeshy.sdk.model.net

import com.google.common.truth.Truth.assertThat
import java.io.IOException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.async
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import org.junit.Test

/** Une lecture à la fois, partagée, puis réutilisée peu de temps — et jamais au-delà d'un événement qui la périme. */
@OptIn(ExperimentalCoroutinesApi::class)
class SharedReadTest {
    private var clock = 1_000L
    private var account: String? = "a"
    private var reads = 0
    private val shared = SharedRead<String>(freshForMillis = 100, now = { clock }, owner = { account })

    private suspend fun read(answer: String? = "r"): String? = shared.get { reads++; answer?.let { "$it$reads" } }

    @Test
    fun `des demandes simultanees ne coutent qu'une lecture`() = runTest {
        val gate = CompletableDeferred<Unit>()
        val asks = List(4) { async { shared.get { reads++; gate.await(); "r" } } }
        runCurrent()
        gate.complete(Unit)

        assertThat(asks.map { it.await() }).containsExactly("r", "r", "r", "r")
        assertThat(reads).isEqualTo(1)
    }

    @Test
    fun `une reponse recente ressert, une vieille se relit`() = runTest {
        assertThat(read()).isEqualTo("r1")
        clock += 99
        assertThat(read()).isEqualTo("r1")
        clock += 1
        assertThat(read()).isEqualTo("r2")
    }

    @Test
    fun `une horloge reculee ne fige pas la reponse`() = runTest {
        read()
        clock -= 5_000
        assertThat(read()).isEqualTo("r2")
    }

    @Test
    fun `forcer relit meme une reponse fraiche`() = runTest {
        read()
        assertThat(shared.get(force = true) { "neuf" }).isEqualTo("neuf")
        assertThat(read()).isEqualTo("neuf")
    }

    @Test
    fun `un echec n'est pas retenu`() = runTest {
        assertThat(read(answer = null)).isNull()
        assertThat(read()).isEqualTo("r2")
    }

    @Test
    fun `une exception remonte a qui la porte et ne bloque personne`() = runTest {
        val failure = runCatching { shared.get { throw IOException("offline") } }.exceptionOrNull()

        assertThat(failure).isInstanceOf(IOException::class.java)
        assertThat(read()).isEqualTo("r1")
    }

    @Test
    fun `une invalidation pendant la lecture fait repartir la demande suivante`() = runTest {
        val gate = CompletableDeferred<Unit>()
        val before = async { shared.get { gate.await(); "avant" } }
        runCurrent()
        shared.invalidate()
        val after = async { shared.get { "apres" } }
        runCurrent()
        gate.complete(Unit)

        assertThat(before.await()).isEqualTo("avant")
        assertThat(after.await()).isEqualTo("apres")
        assertThat(read()).isEqualTo("apres")
    }

    @Test
    fun `le depart de celui qui lisait ne prive pas les autres`() = runTest {
        val gate = CompletableDeferred<Unit>()
        val closing = launch { shared.get { gate.await(); "perdu" } }
        runCurrent()
        val waiting = async { shared.get { "repris" } }
        runCurrent()
        closing.cancel()

        assertThat(waiting.await()).isEqualTo("repris")
    }

    @Test
    fun `la reponse d'un compte n'est jamais remise a un autre`() = runTest {
        read()
        account = "b"
        assertThat(read()).isEqualTo("r2")
    }
}
