package me.meeshy.sdk.model.story

import com.google.common.truth.Truth.assertThat
import java.io.IOException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.currentTime
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import org.junit.Test

/** Les relectures du plateau, une à la fois, et le rattrapage d'une coupure (#26655) : ce qui part, et quand. */
@OptIn(ExperimentalCoroutinesApi::class)
class StoryTrayReadsTest {
    private var account: String? = "a"
    private val departures = mutableListOf<Long>()

    private fun TestScope.reads(read: suspend () -> Unit = {}) = StoryTrayReads(
        now = { currentTime },
        owner = { account },
        read = {
            departures += currentTime
            read()
        },
    )

    private fun TestScope.elapse(millis: Long) {
        advanceTimeBy(millis)
        runCurrent()
    }

    @Test
    fun `quatre ecrans qui relisent ensemble ne coutent qu'une lecture`() = runTest {
        val page = CompletableDeferred<Unit>()
        val reads = reads { page.await() }

        val asked = List(4) { async { reads.reread() } }
        runCurrent()
        page.complete(Unit)

        assertThat(asked.awaitAll()).containsExactly(true, true, true, true)
        assertThat(departures).hasSize(1)
    }

    @Test
    fun `un geste qui suit une lecture finie en refait une`() = runTest {
        val reads = reads()

        reads.reread()
        reads.reread()

        assertThat(departures).hasSize(2)
    }

    @Test
    fun `la relecture d'un autre compte ne se partage pas`() = runTest {
        val page = CompletableDeferred<Unit>()
        val reads = reads { page.await() }
        val first = launch { reads.reread() }
        runCurrent()

        account = "b"
        val second = launch { reads.reread() }
        runCurrent()
        page.complete(Unit)
        listOf(first, second).forEach { it.join() }

        assertThat(departures).hasSize(2)
    }

    @Test
    fun `une lecture partagee qui echoue est un echec pour tous, et la suivante repart`() = runTest {
        val page = CompletableDeferred<Unit>()
        val reads = reads { if (departures.size == 1) page.await() }
        val carried = async { runCatching { reads.reread() } }
        val joined = async { runCatching { reads.reread() } }
        runCurrent()
        page.completeExceptionally(IOException("coupé"))

        assertThat(carried.await().exceptionOrNull()).isInstanceOf(IOException::class.java)
        assertThat(joined.await().getOrThrow()).isFalse()
        assertThat(reads.reread()).isTrue()
        assertThat(departures).hasSize(2)
    }

    @Test
    fun `une reconnexion apres un long calme relit aussitot`() = runTest {
        val reads = reads()
        reads.reread()
        elapse(60_000)

        launch { reads.catchUp() }
        elapse(1_000)

        assertThat(departures).hasSize(2)
    }

    @Test
    fun `deux ecrans qui entendent la meme reconnexion ne font qu'une lecture`() = runTest {
        val reads = reads()

        List(2) { launch { reads.catchUp() } }
        advanceUntilIdle()

        assertThat(departures).hasSize(1)
    }

    @Test
    fun `deux reconnexions en dix secondes ne font qu'une lecture, et la seconde coupure se rattrape ensuite`() = runTest {
        val reads = reads()
        launch { reads.catchUp() }
        elapse(4_000)

        launch { reads.catchUp() }
        elapse(5_000)
        assertThat(departures).hasSize(1)

        advanceUntilIdle()
        assertThat(departures).hasSize(2)
        assertThat(departures.last() - departures.first()).isEqualTo(10_000)
    }

    @Test
    fun `un lien qui clignote ne coute qu'une lecture par fenetre`() = runTest {
        val reads = reads()

        repeat(8) {
            launch { reads.catchUp() }
            elapse(1_000)
        }
        advanceUntilIdle()

        assertThat(departures).hasSize(2)
    }

    @Test
    fun `un tirer pendant l'attente rattrape la coupure a sa place`() = runTest {
        val reads = reads()
        launch { reads.catchUp() }
        elapse(2_000)
        launch { reads.catchUp() }
        elapse(2_000)

        reads.reread()
        advanceUntilIdle()

        assertThat(departures).hasSize(2)
    }

    @Test
    fun `une lecture partie avant la coupure ne la rattrape pas`() = runTest {
        val page = CompletableDeferred<Unit>()
        val reads = reads { if (departures.size == 1) page.await() }
        val before = launch { reads.reread() }
        elapse(3_000)

        launch { reads.catchUp() }
        elapse(1_000)
        page.complete(Unit)
        before.join()
        advanceUntilIdle()

        assertThat(departures).hasSize(2)
    }

    @Test
    fun `une lecture en route que la coupure fait echouer n'emporte pas le rattrapage`() = runTest {
        val page = CompletableDeferred<Unit>()
        val reads = reads { if (departures.size == 1) page.await() }
        launch { runCatching { reads.reread() } }
        elapse(1_000)

        launch { reads.catchUp() }
        elapse(1_000)
        page.completeExceptionally(IOException("coupé"))
        advanceUntilIdle()

        assertThat(departures).hasSize(2)
    }

    @Test
    fun `ce qui vient d'etre publie se lit par une lecture partie apres, sans attendre la fenetre`() = runTest {
        val page = CompletableDeferred<Unit>()
        val reads = reads { if (departures.size == 1) page.await() }
        launch { reads.reread() }
        elapse(1_000)

        val published = async { reads.readAnew() }
        elapse(1_000)
        page.complete(Unit)
        published.await()

        assertThat(departures).containsExactly(0L, 2_000L).inOrder()
    }

    @Test
    fun `une lecture qui echoue pour ma story publiee me le dit`() = runTest {
        val reads = reads { throw IOException("coupé") }

        val published = runCatching { reads.readAnew() }

        assertThat(published.exceptionOrNull()).isInstanceOf(IOException::class.java)
        assertThat(departures).hasSize(1)
    }

    @Test
    fun `une lecture en echec n'arme pas la fenetre`() = runTest {
        val reads = reads { if (departures.size == 1) throw IOException("coupé") }
        launch { runCatching { reads.catchUp() } }
        elapse(1_000)

        launch { reads.catchUp() }
        elapse(1_000)

        assertThat(departures).hasSize(2)
    }

    @Test
    fun `une horloge reculee ne retient pas le rattrapage`() = runTest {
        var clock = 1_000_000L
        val reads = StoryTrayReads(now = { clock }, owner = { account }, read = { departures += clock })
        reads.reread()
        clock -= 500_000

        launch { reads.catchUp() }
        elapse(1_000)

        assertThat(departures).hasSize(2)
    }

    @Test
    fun `un ecran ferme pendant l'attente ne lance plus rien`() = runTest {
        val reads = reads()
        reads.reread()
        val waiting = launch { reads.catchUp() }
        elapse(1_000)

        waiting.cancelAndJoin()
        advanceUntilIdle()

        assertThat(departures).hasSize(1)
    }

    @Test
    fun `un compte parti pendant l'attente ne fait rien lire a celui qui suit`() = runTest {
        val reads = reads()
        reads.reread()
        launch { reads.catchUp() }
        elapse(1_000)

        account = "b"
        advanceUntilIdle()

        assertThat(departures).hasSize(1)
    }
}
