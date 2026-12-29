package me.meeshy.sdk.translation

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.JsonElement
import me.meeshy.sdk.model.ApiResponse
import me.meeshy.sdk.net.MeeshyApi
import me.meeshy.sdk.net.api.TranslationRequestBatchBody
import me.meeshy.sdk.net.api.TranslationRequestBatchEntry
import me.meeshy.sdk.net.api.TranslationRequestBody
import me.meeshy.sdk.net.api.TranslationRequestsApi
import me.meeshy.sdk.preferences.InMemoryPreferenceSnapshotStore
import me.meeshy.sdk.translation.TranslationRequest.Failure
import me.meeshy.sdk.translation.TranslationRequest.Kind
import me.meeshy.sdk.translation.TranslationRequest.State
import me.meeshy.sdk.translation.TranslationRequest.Target
import okhttp3.ResponseBody.Companion.toResponseBody
import org.junit.Test
import retrofit2.HttpException
import retrofit2.Response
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

    /** La route des demandes telle que la passerelle y répond : le vrai service et le vrai décodeur lisent la réponse. */
    private class Gateway(var refusal: Pair<Int, String>? = null, private val knowsBatches: Boolean = false) : TranslationRequestsApi {
        val asked = mutableListOf<String>()
        var listed = 0

        /** Ce que la minute en cours laisse encore passer. */
        var allowance = Int.MAX_VALUE

        /** Une réponse qui se fait attendre, tant qu'elle n'est pas complétée. */
        var answering: CompletableDeferred<Unit>? = null

        override suspend fun ask(body: TranslationRequestBody): ApiResponse<TranslationRequest> {
            asked += body.targetLanguage
            answering?.await()
            (refusal ?: THROTTLED.takeIf { --allowance < 0 })
                ?.let { (status, envelope) -> throw HttpException(Response.error<Any>(status, envelope.toResponseBody())) }
            return ApiResponse(success = true, data = served(body.target, State.PENDING, body.targetLanguage))
        }

        val batches = mutableListOf<List<String>>()

        /** Une passerelle d'avant les lots les refuse par 400 ; les autres rendent une issue par contenu, dans l'ordre. */
        override suspend fun askTogether(body: TranslationRequestBatchBody): ApiResponse<List<TranslationRequestBatchEntry>> {
            if (!knowsBatches) throw HttpException(Response.error<Any>(400, envelope("VALIDATION_ERROR").toResponseBody()))
            batches += body.targets.map { it.id }
            answering?.await()
            return ApiResponse(
                success = true,
                data = body.targets.map { target ->
                    if (--allowance < 0) {
                        TranslationRequestBatchEntry(refusal = TranslationRequestBatchEntry.Refusal(429, "RATE_LIMITED"))
                    } else {
                        val request = served(target, State.PENDING, body.targetLanguage)
                        TranslationRequestBatchEntry(request = MeeshyApi.json.encodeToJsonElement(TranslationRequest.serializer(), request))
                    }
                },
            )
        }

        override suspend fun mine(): ApiResponse<List<JsonElement>> {
            listed++
            return ApiResponse(success = true, data = emptyList())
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

    /** L'horloge du centre suit le temps virtuel : une attente qui se répète finit par faire échouer sa demande, jamais le test par tourner sans fin. */
    private fun TestScope.center(
        service: TranslationRequestsProviding = this@TranslationRequestCenterTest.service,
        gatherMillis: Long = 0,
    ) = TranslationRequestCenter(
        service = service,
        store = store,
        currentAccount = { account },
        nowMillis = { now + testScheduler.currentTime },
        announcer = { entry, _, open -> announced += entry.request.state to open },
        scope = TestScope(UnconfinedTestDispatcher(testScheduler)),
        gatherMillis = gatherMillis,
    )

    private fun TestScope.letPass(millis: Long) {
        advanceTimeBy(millis)
        runCurrent()
    }

    private fun message(id: String) = Target(Kind.MESSAGE, id)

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
    fun `a suite held back halfway leaves the rest together a minute later, and nothing twice`() = runTest {
        val gateway = Gateway(knowsBatches = true).apply { allowance = 2 }
        val sut = center(TranslationRequestsService(gateway), gatherMillis = 40)
        val ids = List(45) { "m$it" }
        ids.forEach { sut.ask(message(it), "fr", place) }
        letPass(40)

        assertThat(gateway.batches).containsExactly(ids.take(20))
        assertThat(sut.ledger.value.unsent.map { it.request.target.id }).containsExactlyElementsIn(ids.drop(2))
        assertThat(announced).isEmpty()

        gateway.allowance = Int.MAX_VALUE
        letPass(MINUTE)

        assertThat(gateway.batches.drop(1)).containsExactly(ids.subList(2, 22), ids.subList(22, 42), ids.subList(42, 45)).inOrder()
        assertThat(gateway.asked).isEmpty()
        assertThat(sut.ledger.value.unsent).isEmpty()
    }

    @Test
    fun `coming back while a suite is on its way does not send it again`() = runTest {
        val answering = CompletableDeferred<Unit>()
        val gateway = Gateway(knowsBatches = true).also { it.answering = answering }
        val sut = center(TranslationRequestsService(gateway), gatherMillis = 40)
        listOf("m1", "m2").forEach { sut.ask(message(it), "fr", place) }
        letPass(40)

        sut.resume()
        answering.complete(Unit)
        runCurrent()

        assertThat(gateway.batches).containsExactly(listOf("m1", "m2"))
        assertThat(sut.ledger.value.unsent).isEmpty()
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
    fun `a throttled request stays under way and leaves again on its own a minute later`() = runTest {
        val gateway = Gateway(refusal = THROTTLED)
        val sut = center(TranslationRequestsService(gateway))

        sut.ask(target, "fr", place)

        assertThat(sut.ledger.value.entries.getValue(key).request.state).isEqualTo(State.PENDING)
        assertThat(sut.ledger.value.unsent).hasSize(1)

        gateway.refusal = null
        letPass(MINUTE - 1)
        assertThat(gateway.asked).hasSize(1)
        letPass(1)

        assertThat(gateway.asked).hasSize(2)
        assertThat(sut.ledger.value.unsent).isEmpty()
        assertThat(sut.ledger.value.entries.getValue(key).request.state).isEqualTo(State.PENDING)
        assertThat(announced).isEmpty()
    }

    @Test
    fun `coming back just before the minute ends does not swallow the retry`() = runTest {
        val gateway = Gateway(refusal = THROTTLED)
        val sut = center(TranslationRequestsService(gateway))
        sut.ask(target, "fr", place)
        letPass(MINUTE - 5_000)
        sut.resume()
        assertThat(gateway.asked).hasSize(2)

        gateway.refusal = null
        letPass(5_000)

        assertThat(gateway.asked).hasSize(3)
        assertThat(sut.ledger.value.unsent).isEmpty()
    }

    @Test
    fun `several throttled requests wait together and leave once each`() = runTest {
        val gateway = Gateway(refusal = THROTTLED_BY_A_PROXY)
        val sut = center(TranslationRequestsService(gateway))
        listOf("fr", "de", "it").forEach { sut.ask(target, it, place) }

        gateway.refusal = null
        letPass(MINUTE)

        assertThat(gateway.asked).containsExactly("fr", "de", "it", "fr", "de", "it")
        assertThat(gateway.listed).isEqualTo(1)
        assertThat(sut.ledger.value.unsent).isEmpty()
    }

    @Test
    fun `a long suite leaves twenty a minute and stops at the first one held back`() = runTest {
        val gateway = Gateway().apply { allowance = 20 }
        val sut = center(TranslationRequestsService(gateway))
        repeat(60) { sut.ask(Target(Kind.MESSAGE, "m$it"), "fr", place) }
        assertThat(gateway.asked).hasSize(60)
        assertThat(sut.ledger.value.unsent).hasSize(40)

        gateway.allowance = 20
        letPass(MINUTE)
        assertThat(gateway.asked).hasSize(60 + 21)
        assertThat(sut.ledger.value.unsent).hasSize(20)

        gateway.allowance = 20
        letPass(MINUTE)
        assertThat(gateway.asked).hasSize(60 + 21 + 20)
        assertThat(sut.ledger.value.unsent).isEmpty()

        letPass(5 * MINUTE)
        assertThat(gateway.asked).hasSize(60 + 21 + 20)
        assertThat(announced).isEmpty()
    }

    @Test
    fun `signing out while the suite leaves sends nothing of it under the next account`() = runTest {
        val gateway = Gateway(refusal = THROTTLED)
        val sut = center(TranslationRequestsService(gateway))
        listOf("fr", "de", "it").forEach { sut.ask(target, it, place) }

        val answering = CompletableDeferred<Unit>()
        gateway.refusal = null
        gateway.answering = answering
        letPass(MINUTE)
        assertThat(gateway.asked).containsExactly("fr", "de", "it", "fr").inOrder()

        sut.clear()
        account = "b"
        sut.resume()
        answering.complete(Unit)
        letPass(MINUTE)

        assertThat(gateway.asked).containsExactly("fr", "de", "it", "fr").inOrder()
        assertThat(gateway.listed).isEqualTo(0)
        assertThat(sut.ledger.value.entries).isEmpty()
    }

    @Test
    fun `coming back while the suite leaves does not send again what has just left`() = runTest {
        val gateway = Gateway(refusal = THROTTLED)
        val sut = center(TranslationRequestsService(gateway))
        listOf("fr", "de").forEach { sut.ask(target, it, place) }

        val answering = CompletableDeferred<Unit>()
        gateway.refusal = null
        gateway.answering = answering
        letPass(MINUTE)
        gateway.answering = null
        letPass(TranslationRequestCenter.SYNC_INTERVAL_MILLIS)
        sut.resume()
        answering.complete(Unit)
        runCurrent()

        assertThat(gateway.asked.count { it == "de" }).isEqualTo(2)
        assertThat(sut.ledger.value.unsent).isEmpty()
    }

    @Test
    fun `a request throttled for half an hour is said to have failed and stops leaving`() = runTest {
        val gateway = Gateway(refusal = THROTTLED)
        val sut = center(TranslationRequestsService(gateway))
        sut.ask(target, "fr", place)

        repeat(30) { letPass(MINUTE) }
        assertThat(gateway.asked).hasSize(31)
        assertThat(announced).isEmpty()

        letPass(MINUTE)
        assertThat(sut.ledger.value.entries.getValue(key).request.failure).isEqualTo(Failure.TIMEOUT)
        assertThat(announced.map { it.first }).containsExactly(State.FAILED)

        letPass(10 * MINUTE)
        assertThat(gateway.asked).hasSize(32)
    }

    @Test
    fun `the wait of an account that signed out says nothing for the next one`() = runTest {
        val gateway = Gateway(refusal = THROTTLED)
        val sut = center(TranslationRequestsService(gateway))
        sut.ask(target, "fr", place)
        letPass(MINUTE / 2)

        sut.clear()
        account = "b"
        sut.ask(target, "de", place)
        gateway.refusal = null
        letPass(MINUTE / 2)
        assertThat(gateway.asked).containsExactly("fr", "de").inOrder()

        letPass(MINUTE / 2)
        assertThat(gateway.asked).containsExactly("fr", "de", "de").inOrder()
    }

    @Test
    fun `a true refusal stays a refusal and never leaves again`() = runTest {
        val refusals = mapOf(
            (404 to envelope("TRANSLATION_GONE")) to Failure.CONTENT_GONE,
            (403 to envelope("TRANSLATION_PROTECTED")) to Failure.NOT_ALLOWED,
            (403 to envelope("TRANSLATION_REQUESTER_CONSENT_REQUIRED")) to Failure.CONSENT_REQUIRED,
            (422 to envelope("TRANSLATION_UNSUPPORTED_PAIR")) to Failure.UNSUPPORTED_PAIR,
            (500 to envelope("INTERNAL_ERROR")) to Failure.UNAVAILABLE,
        )
        refusals.forEach { (refusal, failure) ->
            val gateway = Gateway(refusal)
            val sut = center(TranslationRequestsService(gateway))

            sut.ask(target, "fr", place)
            letPass(MINUTE)

            assertThat(sut.ledger.value.entries.getValue(key).request.failure).isEqualTo(failure)
            assertThat(gateway.asked).hasSize(1)
        }
    }

    @Test
    fun `a gateway older than this route refuses once and is not asked every minute`() = runTest {
        val gateway = Gateway(refusal = 404 to ROUTE_UNKNOWN)
        val sut = center(TranslationRequestsService(gateway))

        sut.ask(target, "fr", place)
        letPass(5 * MINUTE)

        assertThat(sut.ledger.value.entries.getValue(key).request.state).isEqualTo(State.FAILED)
        assertThat(gateway.asked).hasSize(1)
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
        const val MINUTE = 60_000L

        /** Ce que sert `POST /translation-requests` au-delà de vingt demandes par minute. */
        val THROTTLED = 429 to envelope("RATE_LIMIT_EXCEEDED", "Trop de demandes de traduction (social/translate). Veuillez patienter.")
        val THROTTLED_BY_A_PROXY = 429 to "Too Many Requests"

        /** La réponse d'une passerelle d'avant cette route (#9223). */
        const val ROUTE_UNKNOWN = """{"message":"Route POST:/api/v1/translation-requests not found","error":"Not Found","statusCode":404}"""

        fun envelope(code: String, text: String = "Refus") = """{"success":false,"error":"$text","message":"$text","code":"$code"}"""

        fun served(target: Target, state: State, language: String = "fr") = TranslationRequest(
            target = target, sourceLanguage = "es", targetLanguage = language, contentVersion = "v1", engine = TranslationEngine.MEESHY,
            stages = emptyList(), state = state, requestedAt = "2027-01-15T08:00:01.000Z", updatedAt = "2027-01-15T08:00:05.000Z",
        )
    }
}
