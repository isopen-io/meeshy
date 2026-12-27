package me.meeshy.sdk.post

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import me.meeshy.sdk.model.analytics.ContentSurface
import me.meeshy.sdk.model.analytics.ImpressionSource
import me.meeshy.sdk.model.analytics.SocialEvent
import me.meeshy.sdk.model.analytics.StampedSocialEvent
import me.meeshy.sdk.net.ApiError
import me.meeshy.sdk.net.NetworkResult
import org.junit.Test

/** Les vues partent groupées, vite, et jamais une par requête (#26654). */
@OptIn(ExperimentalCoroutinesApi::class)
class ReaderEventsTest {

    private val s1 = "5f1d7f3a9b1e8a0012345671"
    private val s2 = "5f1d7f3a9b1e8a0012345672"

    private class Gateway(var answer: suspend () -> NetworkResult<Unit> = { NetworkResult.Success(Unit) }) {
        val batches = mutableListOf<List<StampedSocialEvent>>()
        val events: List<List<SocialEvent>> get() = batches.map { batch -> batch.map { it.event } }
    }

    private fun TestScope.events(gateway: Gateway, owner: () -> String? = { "me" }) = ReaderEvents(
        deliver = { batch ->
            gateway.batches += batch
            gateway.answer()
        },
        owner = owner,
        scope = TestScope(StandardTestDispatcher(testScheduler)),
        nowMillis = { 1_757_928_864_000L },
    )

    private fun impression(id: String) = SocialEvent.Impression(id, "story", ContentSurface.STORY)

    @Test
    fun `une slide envoie sa vue et son impression dans la meme requete, en deux secondes`() = runTest {
        val gateway = Gateway()
        val events = events(gateway)

        events.impression(s1, ImpressionSource.STORY, ContentSurface.STORY)
        events.view(s1, surface = ContentSurface.STORY)
        advanceTimeBy(ReaderEvents.VIEW_WITHIN_MILLIS + 1)

        assertThat(gateway.events).containsExactly(listOf(impression(s1), SocialEvent.View(s1, surface = ContentSurface.STORY)))
    }

    @Test
    fun `une vue qui suit n'a jamais plus de deux secondes a attendre`() = runTest {
        val gateway = Gateway()
        val events = events(gateway)

        events.view(s1)
        advanceTimeBy(1_500)
        events.view(s2)
        advanceTimeBy(501)

        assertThat(gateway.events.single()).containsExactly(SocialEvent.View(s1), SocialEvent.View(s2)).inOrder()
    }

    @Test
    fun `le temps de lecture d'un contenu deja vu attend le lot suivant`() = runTest {
        val gateway = Gateway()
        val events = events(gateway)
        events.view(s1)
        advanceTimeBy(ReaderEvents.VIEW_WITHIN_MILLIS + 1)

        events.view(s1, durationMs = 4_000)
        advanceTimeBy(3_000)
        assertThat(gateway.batches).hasSize(1)
        events.view(s2)
        advanceTimeBy(ReaderEvents.VIEW_WITHIN_MILLIS + 1)

        assertThat(gateway.events.last()).containsExactly(SocialEvent.View(s1, 4_000), SocialEvent.View(s2)).inOrder()
    }

    @Test
    fun `un temps de lecture qui est la premiere vue part comme une vue`() = runTest {
        val gateway = Gateway()
        events(gateway).view(s1, durationMs = 4_000)
        advanceTimeBy(ReaderEvents.VIEW_WITHIN_MILLIS + 1)

        assertThat(gateway.events.single()).containsExactly(SocialEvent.View(s1, 4_000))
    }

    @Test
    fun `un identifiant local ne part pas, il ferait refuser tout le lot`() = runTest {
        val gateway = Gateway()
        val events = events(gateway)

        events.view("pending_abc")
        events.impression("pending_abc", ImpressionSource.STORY, ContentSurface.STORY)
        events.flush()
        runCurrent()

        assertThat(gateway.batches).isEmpty()
    }

    @Test
    fun `une vue non partie revient au deposant, ou au lot suivant sous le meme identifiant`() = runTest {
        val gateway = Gateway(answer = { NetworkResult.Failure(ApiError("hors ligne", code = "NETWORK")) })
        val events = events(gateway)
        val kept = mutableListOf<ApiError>()

        events.view(s1, onUndelivered = { kept += it })
        events.view(s2)
        events.flush()
        runCurrent()
        gateway.answer = { NetworkResult.Success(Unit) }
        events.flush()
        runCurrent()

        assertThat(kept.map { it.code }).containsExactly("NETWORK")
        assertThat(gateway.events.last()).containsExactly(SocialEvent.View(s2))
        assertThat(gateway.batches.last().single().stamp).isEqualTo(gateway.batches.first().last().stamp)
    }

    @Test
    fun `une vue deposee pendant un envoi n'annule pas cet envoi`() = runTest {
        val answered = CompletableDeferred<Unit>()
        val gateway = Gateway()
        gateway.answer = { answered.await(); NetworkResult.Success(Unit) }
        val events = events(gateway)
        val lost = mutableListOf<ApiError>()

        events.view(s1, onUndelivered = { lost += it })
        advanceTimeBy(ReaderEvents.VIEW_WITHIN_MILLIS + 1)
        events.view(s2)
        advanceTimeBy(ReaderEvents.VIEW_WITHIN_MILLIS + 1)
        answered.complete(Unit)
        runCurrent()

        assertThat(gateway.events.flatten()).containsExactly(SocialEvent.View(s1), SocialEvent.View(s2)).inOrder()
        assertThat(lost).isEmpty()
    }

    @Test
    fun `la vue d'un compte ne part jamais sous un autre`() = runTest {
        val gateway = Gateway()
        var account: String? = "me"
        val events = events(gateway, owner = { account })

        events.view(s1)
        account = "other"
        advanceTimeBy(ReaderEvents.VIEW_WITHIN_MILLIS + 1)

        assertThat(gateway.batches).isEmpty()
    }
}
