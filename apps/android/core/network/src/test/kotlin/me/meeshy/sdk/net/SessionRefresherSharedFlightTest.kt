package me.meeshy.sdk.net

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.async
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.yield
import org.junit.Test
import java.io.IOException

/** #26657 — un renouvellement se partage, abouti ou non, et n'appartient à aucun de ceux qui l'attendent. */
class SessionRefresherSharedFlightTest {

    private class Fixture {
        val store = InMemoryTokenStore(jwt = "jwt-1", sessionToken = "s", userId = "u1")
        val transition = SessionTransitionFlags()
        val answers = mutableListOf<CompletableDeferred<String?>>()
        val refresher = SessionRefresher(store, transition, nowEpochSeconds = { Double.MAX_VALUE }) {
            CompletableDeferred<String?>().also { answers += it }.await()
        }
    }

    @Test
    fun `le premier qui attend s'en va, le suivant recoit le meme jeton neuf`() = runTest {
        val f = Fixture()
        val leaving = launch { f.refresher.renew("jwt-1", sentUnderGeneration = null) }
        val staying = async { f.refresher.renew("jwt-1", sentUnderGeneration = null) }
        yield()

        leaving.cancelAndJoin()
        f.answers.single().complete("jwt-2")

        assertThat((staying.await() as Renewal.Renewed).jwt).isEqualTo("jwt-2")
        assertThat(f.answers).hasSize(1)
        assertThat(f.store.jwt).isEqualTo("jwt-2")
    }

    @Test
    fun `un renouvellement sans reponse vaut pour tous ceux qui l'attendaient`() = runTest {
        val f = Fixture()
        val waiting = List(5) { async { f.refresher.renew("jwt-1", sentUnderGeneration = null) } }
        yield()

        f.answers.single().completeExceptionally(IOException("offline"))

        assertThat(waiting.map { it.await() }.toSet()).containsExactly(Renewal.Deferred)
        assertThat(f.answers).hasSize(1)
    }

    @Test
    fun `le compte suivant ne rejoint pas le renouvellement du compte quitte`() = runTest {
        val f = Fixture()
        val left = async { f.refresher.renew("jwt-1", sentUnderGeneration = null) }
        yield()
        f.transition.bumpGeneration()
        f.store.jwt = "jwt-b"
        f.store.userId = "u2"

        val next = async { f.refresher.renew("jwt-b", sentUnderGeneration = null) }
        yield()
        f.answers[1].complete("jwt-b2")
        f.answers[0].complete("jwt-a2")

        assertThat((next.await() as Renewal.Renewed).jwt).isEqualTo("jwt-b2")
        assertThat(left.await()).isEqualTo(Renewal.Abandoned)
        assertThat(f.store.jwt).isEqualTo("jwt-b2")
    }
}
