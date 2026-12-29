package me.meeshy.sdk.socket

import app.cash.turbine.test
import com.google.common.truth.Truth.assertThat
import io.mockk.every
import io.mockk.mockk
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.TestCoroutineScheduler
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.Json
import me.meeshy.sdk.model.relation.RelationLevel
import me.meeshy.sdk.model.relation.RelationRitualStage
import me.meeshy.sdk.model.relation.RelationSettingsScope
import me.meeshy.sdk.model.relation.SharedLocationCircle
import me.meeshy.sdk.model.relation.SharedLocationPrecision
import me.meeshy.sdk.model.relation.TalkieEvent
import me.meeshy.sdk.model.socket.SocketEventNames
import org.json.JSONObject
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/** Les quatre événements du lien (#13938) atteignent leurs flux typés — iso `RelationSocketEventsTests.swift`. */
@RunWith(RobolectricTestRunner::class)
class RelationSocketEventsManagerTest {
    private val json = Json { ignoreUnknownKeys = true; isLenient = true; explicitNulls = false; coerceInputValues = true }
    private val scheduler = TestCoroutineScheduler()

    private fun wired(): Pair<RelationSocketEventsManager, Map<String, (Array<Any>) -> Unit>> {
        val handlers = mutableMapOf<String, (Array<Any>) -> Unit>()
        val socket: SocketManager = mockk(relaxed = true)
        every { socket.on(any(), any()) } answers { handlers[firstArg()] = secondArg() }
        val router = SocketEventRouter(SocketEventRegistrar { event, callback -> socket.on(event, callback) }, StandardTestDispatcher(scheduler))
        return RelationSocketEventsManager(router, json).also { it.attach() } to handlers
    }

    private fun Map<String, (Array<Any>) -> Unit>.deliver(event: String, payload: String) {
        getValue(event).invoke(arrayOf(JSONObject(payload)))
        scheduler.advanceUntilIdle()
    }

    @Test
    fun `les evenements du lien sont ecoutes, la baisse faite par mes autres appareils comprise`() {
        val (_, handlers) = wired()

        assertThat(handlers.keys).containsAtLeast(
            SocketEventNames.RELATION_LEVEL_RAISED,
            SocketEventNames.RELATION_LEVEL_LOWERED,
            SocketEventNames.RELATION_RITUAL_STARTED,
            SocketEventNames.RELATION_RITUAL_PROGRESS,
            SocketEventNames.RELATION_RITUAL_COMPLETED,
            SocketEventNames.RELATION_SETTINGS_CHANGED,
        )
        assertThat(handlers.keys.filter { it.startsWith("relation:") }).hasSize(6)
    }

    @Test
    fun `un reglage change sur un autre appareil atteint son flux, une famille inconnue non`() = runTest {
        val (manager, handlers) = wired()
        manager.settingsChanged.test {
            handlers.deliver(SocketEventNames.RELATION_SETTINGS_CHANGED, """{"userId":"u2","scope":"moonwalk","at":"2026-12-06T01:00:00Z"}""")
            handlers.deliver(SocketEventNames.RELATION_SETTINGS_CHANGED, """{"userId":"u2","scope":"phone-reachability","at":"2026-12-06T01:00:00Z"}""")
            val event = awaitItem()
            assertThat(event.userId).isEqualTo("u2")
            assertThat(event.scope).isEqualTo(RelationSettingsScope.PHONE_REACHABILITY)
            cancelAndIgnoreRemainingEvents()
        }
    }

    @Test
    fun `un niveau monte nomme l'autre personne et son nouveau niveau`() = runTest {
        val (manager, handlers) = wired()
        manager.levelRaised.test {
            handlers.deliver(SocketEventNames.RELATION_LEVEL_RAISED, """{"userId":"u2","level":"CLOSE","at":"2026-11-02T10:00:00Z"}""")
            val event = awaitItem()
            assertThat(event.userId).isEqualTo("u2")
            assertThat(event.raisedTo).isEqualTo(RelationLevel.CLOSE)
            cancelAndIgnoreRemainingEvents()
        }
    }

    @Test
    fun `la progression du rituel porte son etat, un etat inconnu se lit absent`() = runTest {
        val (manager, handlers) = wired()
        manager.ritualProgress.test {
            handlers.deliver(SocketEventNames.RELATION_RITUAL_PROGRESS, """{"token":"t","userId":"u2","stage":"held"}""")
            assertThat(awaitItem().servedStage).isEqualTo(RelationRitualStage.HELD)
            handlers.deliver(SocketEventNames.RELATION_RITUAL_PROGRESS, """{"token":"t","userId":"u2","stage":"moonwalk"}""")
            assertThat(awaitItem().servedStage).isNull()
            cancelAndIgnoreRemainingEvents()
        }
    }

    @Test
    fun `le rituel ouvert puis scelle atteignent leurs flux`() = runTest {
        val (manager, handlers) = wired()
        manager.ritualStarted.test {
            handlers.deliver(
                SocketEventNames.RELATION_RITUAL_STARTED,
                """{"token":"t","userId":"u2","requestId":"r","expiresAt":"2026-11-02T10:05:00Z","holdWindowMs":15000}""",
            )
            assertThat(awaitItem().holdWindowMs).isEqualTo(15_000L)
            cancelAndIgnoreRemainingEvents()
        }
        manager.ritualCompleted.test {
            handlers.deliver(SocketEventNames.RELATION_RITUAL_COMPLETED, """{"token":"t","userId":"u2","level":"BLOOD"}""")
            assertThat(awaitItem().token).isEqualTo("t")
            cancelAndIgnoreRemainingEvents()
        }
    }

    @Test
    fun `une baisse faite sur un autre de mes appareils atteint son flux, et la revision du lien avance avant lui`() = runTest {
        val (manager, handlers) = wired()
        manager.levelLowered.test {
            handlers.deliver(
                SocketEventNames.RELATION_LEVEL_LOWERED,
                """{"userId":"u2","grantedByMe":"FRIEND","effectiveLevel":"FRIEND","at":"2026-12-28T10:00:00Z"}""",
            )
            assertThat(awaitItem().loweredTo).isEqualTo(RelationLevel.FRIEND)
            assertThat(manager.linkRevision).isEqualTo(1)
            cancelAndIgnoreRemainingEvents()
        }
        handlers.deliver(SocketEventNames.RELATION_SETTINGS_CHANGED, """{"userId":"u2","scope":"famille-future"}""")
        assertThat(manager.linkRevision).isEqualTo(2)
    }

    @Test
    fun `l'arret d'un Bring atteint son flux, pour que l'expediteur cesse d'annoncer la sonnerie`() = runTest {
        val (manager, handlers) = wired()
        manager.bringStopped.test {
            handlers.deliver(
                SocketEventNames.BRING_STOPPED,
                """{"bringId":"b1","fromUserId":"me","toUserId":"u2","reason":"recipient","stoppedAt":"2026-11-07T10:00:00Z"}""",
            )
            assertThat(awaitItem().bringId).isEqualTo("b1")
            cancelAndIgnoreRemainingEvents()
        }
    }

    @Test
    fun `le talkie recu arrive sur un seul flux, dans l'ordre du fil, le fragment avec son binaire natif`() = runTest {
        val (manager, handlers) = wired()
        manager.talkie.test {
            handlers.getValue(SocketEventNames.TALKIE_INCOMING).invoke(
                arrayOf(JSONObject("""{"talkieId":"t1","fromUserId":"u2","codec":"aac-adts","startedAt":"2026-11-08T05:00:00Z","maxDurationMs":30000}""")),
            )
            handlers.getValue(SocketEventNames.TALKIE_CHUNK).invoke(
                arrayOf(JSONObject().put("talkieId", "t1").put("fromUserId", "u2").put("seq", 0).put("data", byteArrayOf(7, 8))),
            )
            handlers.getValue(SocketEventNames.TALKIE_ENDED).invoke(
                arrayOf(JSONObject("""{"talkieId":"t1","fromUserId":"u2","toUserId":"me","reason":"cut","endedAt":"x"}""")),
            )
            scheduler.advanceUntilIdle()

            assertThat((awaitItem() as TalkieEvent.Opened).incoming.isPlayable).isTrue()
            val chunk = (awaitItem() as TalkieEvent.Spoken).chunk
            assertThat(chunk.seq).isEqualTo(0)
            assertThat(chunk.data.toList()).containsExactly(7.toByte(), 8.toByte()).inOrder()
            assertThat((awaitItem() as TalkieEvent.Closed).ended.silencesNow).isTrue()
            cancelAndIgnoreRemainingEvents()
        }
    }

    @Test
    fun `un fragment sans son binaire ne se publie pas`() = runTest {
        val (manager, handlers) = wired()
        manager.talkie.test {
            handlers.deliver(SocketEventNames.TALKIE_CHUNK, """{"talkieId":"t1","fromUserId":"u2","seq":0,"data":"AAEC"}""")
            expectNoEvents()
            cancelAndIgnoreRemainingEvents()
        }
    }

    @Test
    fun `une position partagee atteint son flux bornee, une charge hors du contrat n'arrive jamais`() = runTest {
        val (manager, handlers) = wired()
        manager.sharedLocationChanged.test {
            handlers.deliver(
                SocketEventNames.LOCATION_SHARE_CHANGED,
                """{"userId":"u2","latitude":95.0,"longitude":2.0,"precision":"city","radiusMeters":12000,"updatedAt":"2026-11-13T18:00:00Z","expiresAt":"2026-11-13T19:00:00Z"}""",
            )
            handlers.deliver(
                SocketEventNames.LOCATION_SHARE_CHANGED,
                """{"userId":"u2","latitude":48.85,"longitude":2.35,"precision":"neighborhood","radiusMeters":1200,"accuracy":4,"circle":"CLOSE","updatedAt":"2026-11-13T18:00:00Z","expiresAt":"2026-11-13T19:00:00Z"}""",
            )
            val served = awaitItem()
            assertThat(served.userId).isEqualTo("u2")
            assertThat(served.precision).isEqualTo(SharedLocationPrecision.NEIGHBORHOOD)
            assertThat(served.circle).isEqualTo(SharedLocationCircle.CLOSE)
            expectNoEvents()
            cancelAndIgnoreRemainingEvents()
        }
    }

    @Test
    fun `la fin d'un partage nomme la personne`() = runTest {
        val (manager, handlers) = wired()
        manager.sharedLocationEnded.test {
            handlers.deliver(SocketEventNames.LOCATION_SHARE_ENDED, """{"userId":"u2"}""")
            assertThat(awaitItem().userId).isEqualTo("u2")
            cancelAndIgnoreRemainingEvents()
        }
    }

    @Test
    fun `l'annonce que mon partage a change reveille le centre, sans rien porter`() = runTest {
        val (manager, handlers) = wired()
        manager.sharedLocationOwnChanged.test {
            handlers.deliver(SocketEventNames.LOCATION_SHARE_OWN_CHANGED, """{}""")
            assertThat(awaitItem()).isEqualTo(Unit)
            cancelAndIgnoreRemainingEvents()
        }
    }
}
