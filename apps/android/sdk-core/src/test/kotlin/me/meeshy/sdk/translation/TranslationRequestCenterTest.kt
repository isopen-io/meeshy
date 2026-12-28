package me.meeshy.sdk.translation

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runTest
import me.meeshy.sdk.preferences.InMemoryPreferenceSnapshotStore
import me.meeshy.sdk.translation.TranslationRequest.Failure
import me.meeshy.sdk.translation.TranslationRequest.Kind
import me.meeshy.sdk.translation.TranslationRequest.State
import me.meeshy.sdk.translation.TranslationRequest.Target
import org.junit.Test
import java.time.Instant

/** Une demande de traduction survit à la feuille, à l'écran et à l'app (#26314). Mêmes réponses que sur iOS. */
@OptIn(ExperimentalCoroutinesApi::class)
class TranslationRequestCenterTest {

    private val target = Target(Kind.MESSAGE, "m1")
    private val place = TranslationPlace.Message(conversationId = "c1", messageId = "m1")
    private val key = TranslationRequestLedger.keyOf(target, "fr")
    private val store = InMemoryPreferenceSnapshotStore()
    private val service = FakeService()
    private val announced = mutableListOf<Pair<State, () -> Unit>>()
    private var account: String? = "a"
    private var now = Instant.parse("2027-01-15T08:00:00Z").toEpochMilli()

    private class FakeService : TranslationRequestsProviding {
        var answer: (Target, String) -> TranslationAskOutcome = { target, language -> TranslationAskOutcome.Served(served(target, State.PENDING, language)) }
        var kept: List<TranslationRequest>? = emptyList()
        val asked = mutableListOf<Pair<Target, String>>()

        override suspend fun ask(target: Target, language: String): TranslationAskOutcome {
            asked += target to language
            return answer(target, language)
        }

        val batches = mutableListOf<List<Target>>()

        override suspend fun askTogether(targets: List<Target>, language: String): List<TranslationAskOutcome> {
            batches += targets
            return super.askTogether(targets, language)
        }

        var listed = 0

        override suspend fun mine(): List<TranslationRequest>? {
            listed++
            return kept
        }
    }

    private class Host(val visible: Set<String> = emptySet(), val closed: Set<String> = emptySet()) : TranslationContentHost {
        val arrived = mutableListOf<String>()
        val displayed = mutableMapOf<String, String>()

        override fun shows(contentId: String) = contentId in visible
        override fun isClosedToReader(contentId: String) = contentId in closed
        override suspend fun translationArrived(entry: TranslationRequestLedger.Entry) {
            arrived += entry.contentId
        }
        override fun display(language: String, contentId: String) {
            displayed[contentId] = language
        }
    }

    private fun TestScope.center(gatherMillis: Long = 0) = TranslationRequestCenter(
        service = service,
        store = store,
        currentAccount = { account },
        nowMillis = { now },
        announcer = { entry, _, open -> announced += entry.request.state to open },
        scope = TestScope(UnconfinedTestDispatcher(testScheduler)),
        gatherMillis = gatherMillis,
    )

    private fun message(id: String) = Target(TranslationRequest.Kind.MESSAGE, id)

    @Test
    fun `a suite of messages leaves as one batch per language, each with its own answer`() = runTest {
        val sut = center(gatherMillis = 40)
        service.answer = { target, language ->
            if (target.id == "m2") TranslationAskOutcome.Refused(Failure.REJECTED) else TranslationAskOutcome.Served(served(target, State.PENDING, language))
        }

        listOf("m1", "m2", "m3").forEach { sut.ask(message(it), "fr", place) }
        sut.ask(message("m1"), "de", place)
        testScheduler.advanceUntilIdle()

        assertThat(service.batches).containsExactly(listOf(message("m1"), message("m2"), message("m3")), listOf(message("m1")))
        assertThat(sut.ledger.value.entries.getValue(TranslationRequestLedger.keyOf(message("m2"), "fr")).request.state).isEqualTo(State.FAILED)
        assertThat(sut.ledger.value.unsent).isEmpty()
    }

    @Test
    fun `what waited offline leaves together with the network`() = runTest {
        service.answer = { _, _ -> TranslationAskOutcome.NoAnswer }
        center().run { listOf("m1", "m2", "m3").forEach { ask(message(it), "fr", place) } }
        service.batches.clear()

        center().resume()

        assertThat(service.batches).containsExactly(listOf(message("m1"), message("m2"), message("m3")))
    }

    @Test
    fun `an account that leaves while its suite gathers sends nothing, nor does the next one for it`() = runTest {
        val sut = center(gatherMillis = 40)
        sut.ask(message("m1"), "fr", place)
        sut.clear()
        account = "b"
        sut.ask(message("m9"), "fr", place)
        testScheduler.advanceUntilIdle()

        assertThat(service.batches).containsExactly(listOf(message("m9")))
    }

    @Test
    fun `asking twice sends one request`() = runTest {
        val sut = center()
        sut.ask(target, "fr", place)
        sut.ask(target, "fr", place)
        assertThat(service.asked).containsExactly(target to "fr")
        val underWay = sut.underWay("c1", flowOf(true)).first()
        assertThat(underWay.mapValues { (_, news) -> news.requests.map { it.request.targetLanguage } }).containsExactly("m1", listOf("fr"))
        assertThat(sut.underWay("c2", flowOf(true)).first()).isEmpty()
    }

    @Test
    fun `the network changes only what waits to leave, a refusal stays told and a success goes quiet`() = runTest {
        val sut = center()
        sut.ask(target, "fr", place)
        assertThat(sut.underWay("c1", flowOf(false)).first().getValue("m1").isOnline).isTrue()

        service.answer = { _, _ -> TranslationAskOutcome.NoAnswer }
        sut.ask(target, "de", place)
        assertThat(sut.underWay("c1", flowOf(false)).first().getValue("m1").isOnline).isFalse()

        service.answer = { _, _ -> TranslationAskOutcome.Refused(Failure.REJECTED) }
        sut.ask(target, "it", place)
        sut.receive(served(target, State.READY, "fr"))
        assertThat(sut.underWay("c1", flowOf(true)).first().getValue("m1").requests.map { it.request.targetLanguage }).containsExactly("de", "it")
    }

    @Test
    fun `signed out nothing is kept nor sent`() = runTest {
        account = null
        val sut = center()
        sut.ask(target, "fr", place)
        assertThat(sut.ledger.value.entries).isEmpty()
        assertThat(service.asked).isEmpty()
    }

    @Test
    fun `an offline request survives a relaunch and leaves with the network`() = runTest {
        service.answer = { _, _ -> TranslationAskOutcome.NoAnswer }
        center().ask(target, "fr", place)
        service.answer = { target, language -> TranslationAskOutcome.Served(served(target, State.PENDING, language)) }

        val relaunched = center()
        relaunched.resume()

        assertThat(service.asked).hasSize(2)
        assertThat(relaunched.ledger.value.entries.getValue(key).place).isEqualTo(place)
        assertThat(relaunched.ledger.value.unsent).isEmpty()
    }

    @Test
    fun `coming back with nothing under way asks the server nothing`() = runTest {
        val sut = center()

        sut.onForeground()
        now += TranslationRequestCenter.SYNC_INTERVAL_MILLIS
        sut.resume()

        assertThat(service.listed).isEqualTo(0)
    }

    @Test
    fun `coming back while Meeshy still translates reads where the request stands`() = runTest {
        val sut = center()
        sut.ask(target, "fr", place)
        service.kept = listOf(served(target, State.READY))

        sut.resume()

        assertThat(service.listed).isEqualTo(1)
        assertThat(sut.ledger.value.entries.getValue(key).request.state).isEqualTo(State.READY)
        now += TranslationRequestCenter.SYNC_INTERVAL_MILLIS
        sut.resume()
        assertThat(service.listed).isEqualTo(1)
    }

    @Test
    fun `a refusal is said once with its reason`() = runTest {
        service.answer = { _, _ -> TranslationAskOutcome.Refused(Failure.UNSUPPORTED_PAIR) }
        val sut = center()
        sut.ask(target, "fr", place)
        assertThat(sut.ledger.value.entries.getValue(key).request.failure).isEqualTo(Failure.UNSUPPORTED_PAIR)
        assertThat(announced.map { it.first }).containsExactly(State.FAILED)
    }

    @Test
    fun `a ready translation is announced once and reaches the open screens`() = runTest {
        val sut = center()
        val host = Host()
        sut.attach(host)
        sut.ask(target, "fr", place)
        sut.receive(served(target, State.READY))
        sut.receive(served(target, State.READY))
        assertThat(announced.map { it.first }).containsExactly(State.READY)
        assertThat(host.arrived).containsExactly("m1")
    }

    @Test
    fun `a request settled on another device stays silent`() = runTest {
        center().receive(served(target, State.READY))
        assertThat(announced).isEmpty()
    }

    @Test
    fun `nothing is announced for a visible content nor for a protected one`() = runTest {
        val sut = center()
        sut.onForeground()
        val host = Host(visible = setOf("m1"), closed = setOf("m2"))
        sut.attach(host)
        val hidden = Target(Kind.MESSAGE, "m2")
        sut.ask(target, "fr", place)
        sut.ask(hidden, "fr", TranslationPlace.Message("c1", "m2"))
        sut.receive(served(target, State.READY))
        sut.receive(served(hidden, State.READY))
        assertThat(announced).isEmpty()
        assertThat(host.arrived).containsExactly("m1", "m2")
    }

    @Test
    fun `touching the pill opens the content in that language even on a screen opened later`() = runTest {
        val sut = center()
        val places = mutableListOf<TranslationPlace>()
        backgroundScope.launch(UnconfinedTestDispatcher(testScheduler)) { sut.placesToOpen.collect { places += it } }
        sut.ask(target, "fr", place)
        sut.receive(served(target, State.READY))
        announced.single().second()

        val host = Host()
        sut.attach(host)
        assertThat(places).containsExactly(place)
        assertThat(host.displayed).containsExactly("m1", "fr")

        sut.adopted("m1")
        val next = Host()
        sut.attach(next)
        assertThat(next.displayed).isEmpty()
    }

    @Test
    fun `touching a failure opens the sheet of the content`() = runTest {
        val sut = center()
        sut.ask(target, "fr", place)
        sut.receive(served(target, State.FAILED).copy(failure = Failure.TIMEOUT))
        announced.single().second()
        assertThat(sut.sheetContentId.value).isEqualTo("m1")
        sut.sheetOpened("m1")
        assertThat(sut.sheetContentId.value).isNull()
    }

    @Test
    fun `the device that succeeds asks nothing of the server`() = runTest {
        val sut = center()
        sut.follow(target, "fr", place, mayLeaveDevice = true) { true }
        assertThat(service.asked).isEmpty()
        assertThat(sut.ledger.value.entries.getValue(key).request.state).isEqualTo(State.READY)
    }

    @Test
    fun `the device that fails hands over to Meeshy when the content may leave`() = runTest {
        center().follow(target, "fr", place, mayLeaveDevice = true) { false }
        assertThat(service.asked).containsExactly(target to "fr")
    }

    @Test
    fun `an encrypted content never reaches the server even when the device fails`() = runTest {
        val sut = center()
        sut.follow(target, "fr", place, mayLeaveDevice = false) { false }
        now += TranslationRequestCenter.SYNC_INTERVAL_MILLIS
        sut.resume()
        assertThat(service.asked).isEmpty()
        assertThat(sut.ledger.value.entries.getValue(key).request.state).isEqualTo(State.FAILED)
    }

    @Test
    fun `a device gone silent on an encrypted content fails without the server`() = runTest {
        center().follow(target, "fr", place, mayLeaveDevice = false) { kotlinx.coroutines.awaitCancellation() }
        now += TranslationRequestCenter.DEVICE_SILENCE_MILLIS
        val relaunched = center()
        relaunched.resume()
        assertThat(service.asked).isEmpty()
        assertThat(relaunched.ledger.value.entries.getValue(key).request.state).isEqualTo(State.FAILED)
    }

    @Test
    fun `another account never reads the requests of the first`() = runTest {
        val sut = center()
        sut.ask(target, "fr", place)
        account = "b"
        sut.receive(served(Target(Kind.MESSAGE, "m2"), State.PENDING))
        assertThat(sut.ledger.value.entries).doesNotContainKey(key)
    }

    @Test
    fun `signing out leaves nothing on the device`() = runTest {
        val sut = center()
        sut.ask(target, "fr", place)
        sut.clear()
        assertThat(sut.ledger.value.entries).isEmpty()
        assertThat(store.observe(TranslationRequestCenter.keyOf("a")).first()).isEqualTo("{}")
    }

    @Test
    fun `translations settled together make one pill - a lone one says its language`() = runTest {
        val sut = TranslationPillCenter(backgroundScope)
        val pills = mutableListOf<TranslationPill>()
        backgroundScope.launch(UnconfinedTestDispatcher(testScheduler)) { sut.pills.collect { pills += it } }
        fun say(state: State) {
            val entry = TranslationRequestLedger.Entry(served(target, state))
            val announcement = TranslationAnnouncement.of(state, null, isAutomatic = false, isVisible = false, isProtected = false, wasAnnounced = false)
            sut.announce(entry, requireNotNull(announcement)) {}
        }
        say(State.READY)
        advanceTimeBy(TranslationPillCenter.GROUPING_MILLIS + 1)
        say(State.READY)
        say(State.READY)
        say(State.FAILED)
        advanceTimeBy(TranslationPillCenter.GROUPING_MILLIS + 1)

        assertThat(pills.map { it.language to it.count }).containsExactly("fr" to 1, null to 2).inOrder()
        assertThat(pills.last().tone).isEqualTo(TranslationAnnouncement.Tone.SUCCESS)
        assertThat(pills.last().open).isNull()
    }

    private companion object {
        fun served(target: Target, state: State, language: String = "fr") = TranslationRequest(
            target = target, sourceLanguage = "es", targetLanguage = language, contentVersion = "v1", engine = TranslationEngine.MEESHY,
            stages = emptyList(), state = state, requestedAt = "2027-01-15T08:00:01.000Z", updatedAt = "2027-01-15T08:00:05.000Z",
        )
    }
}
