package me.meeshy.sdk.callavailability

import com.google.common.truth.Truth.assertThat
import java.time.Instant
import java.time.ZoneId
import kotlinx.coroutines.test.runTest
import me.meeshy.sdk.model.callavailability.CallAvailabilityClearAckWire
import me.meeshy.sdk.model.callavailability.CallAvailabilityDuration
import me.meeshy.sdk.model.callavailability.CallAvailabilityMineWire
import me.meeshy.sdk.model.callavailability.CallAvailabilityPersonSettingsBody
import me.meeshy.sdk.model.callavailability.CallAvailabilityPersonSettingsWire
import me.meeshy.sdk.model.callavailability.CallAvailabilitySetAckWire
import me.meeshy.sdk.model.callavailability.CallAvailabilitySetBody
import me.meeshy.sdk.model.callavailability.CallAvailabilityShareOutcome
import me.meeshy.sdk.model.callavailability.OwnCallAvailability
import me.meeshy.sdk.model.callavailability.OwnCallAvailabilitySnapshot
import me.meeshy.sdk.model.relation.RelationLevel
import me.meeshy.sdk.net.ApiError
import me.meeshy.sdk.net.NetworkResult
import me.meeshy.sdk.relation.LeveledSettings
import org.junit.Test

/** La pose, l'extinction, la relecture de mon statut et l'exclusion par personne de « dispo pour un appel » (#18743). */
class CallAvailabilitySettingsRepositoryTest {
    private val paris = ZoneId.of("Europe/Paris")
    private val now = Instant.parse("2026-12-04T17:00:00Z").toEpochMilli()
    private val since = "2026-12-04T17:00:00Z"
    private val until = "2026-12-04T18:00:00Z"
    private val millis = { iso: String -> Instant.parse(iso).toEpochMilli() }

    private fun refused(code: String?, status: Int) = NetworkResult.Failure(ApiError("refusé", code = code, httpStatus = status))

    private class MemoryCache(var stored: OwnCallAvailabilitySnapshot? = null) : OwnCallAvailabilityCache {
        override fun read(): OwnCallAvailabilitySnapshot? = stored

        override fun write(snapshot: OwnCallAvailabilitySnapshot?) {
            stored = snapshot
        }
    }

    private class Sent {
        val sets = mutableListOf<CallAvailabilitySetBody>()
        var clears = 0
        val shares = mutableListOf<Pair<String, CallAvailabilityPersonSettingsBody>>()
    }

    private fun repository(
        sent: Sent = Sent(),
        cache: MemoryCache = MemoryCache(),
        set: () -> NetworkResult<CallAvailabilitySetAckWire> = { NetworkResult.Success(CallAvailabilitySetAckWire(true, since, until, 3)) },
        clear: () -> NetworkResult<CallAvailabilityClearAckWire> = { NetworkResult.Success(CallAvailabilityClearAckWire(true)) },
        mine: () -> NetworkResult<CallAvailabilityMineWire> = { NetworkResult.Success(CallAvailabilityMineWire(false, null, null)) },
        shared: Boolean = true,
        level: String? = "FRIEND",
        setPerson: (String, CallAvailabilityPersonSettingsBody) -> NetworkResult<CallAvailabilityPersonSettingsWire> = { id, body ->
            NetworkResult.Success(CallAvailabilityPersonSettingsWire(id, body.shared))
        },
    ) = CallAvailabilitySettingsRepository(
        CallAvailabilitySettingsCalls(
            set = { body -> sent.sets += body; set() },
            clear = { sent.clears++; clear() },
            mine = { mine() },
            person = { LeveledSettings(RelationLevel.of(level), CallAvailabilityPersonSettingsWire("u2", shared)) },
            setPerson = { id, body -> sent.shares += id to body; setPerson(id, body) },
            viewerId = { "me" },
            cache = cache,
            nowMillis = { now },
            zone = { paris },
        ),
    )

    @Test
    fun `la pose envoie la duree et le fuseau de l'appareil, puis garde l'accuse`() = runTest {
        val sent = Sent()
        val cache = MemoryCache()
        val repo = repository(sent, cache)
        assertThat(repo.set(CallAvailabilityDuration.HOUR)).isEqualTo(CallAvailabilityGestureOutcome.DONE)
        assertThat(sent.sets).containsExactly(CallAvailabilitySetBody("hour", "Europe/Paris"))
        assertThat(repo.own.value).isEqualTo(OwnCallAvailability(millis(since), millis(until)))
        assertThat(cache.stored?.viewerId).isEqualTo("me")
    }

    @Test
    fun `la pose est optimiste et revient en arriere sur un refus`() = runTest {
        var seenDuringCall: OwnCallAvailability? = null
        lateinit var repo: CallAvailabilitySettingsRepository
        repo = repository(set = {
            seenDuringCall = repo.own.value
            refused("CALL_AVAILABILITY_BUSY", 503)
        })
        assertThat(repo.set(CallAvailabilityDuration.EVENING)).isEqualTo(CallAvailabilityGestureOutcome.BUSY)
        assertThat(seenDuringCall?.untilMillis).isEqualTo(Instant.parse("2026-12-04T23:00:00Z").toEpochMilli())
        assertThat(repo.own.value).isNull()
    }

    @Test
    fun `reposer pendant un statut en cours garde son debut`() = runTest {
        val cache = MemoryCache(OwnCallAvailabilitySnapshot("me", OwnCallAvailability(now - 600_000L, now + 60_000L)))
        var seenDuringCall: OwnCallAvailability? = null
        lateinit var repo: CallAvailabilitySettingsRepository
        repo = repository(cache = cache, set = {
            seenDuringCall = repo.own.value
            refused(null, 500)
        })
        assertThat(repo.set(CallAvailabilityDuration.HOUR)).isEqualTo(CallAvailabilityGestureOutcome.FAILED)
        assertThat(seenDuringCall?.sinceMillis).isEqualTo(now - 600_000L)
        assertThat(repo.own.value).isEqualTo(OwnCallAvailability(now - 600_000L, now + 60_000L))
    }

    @Test
    fun `plus dispo efface tout de suite et revient sur un refus`() = runTest {
        val cache = MemoryCache(OwnCallAvailabilitySnapshot("me", OwnCallAvailability(now - 1_000L, now + 60_000L)))
        val sent = Sent()
        assertThat(repository(sent, cache).end()).isEqualTo(CallAvailabilityGestureOutcome.DONE)
        assertThat(sent.clears).isEqualTo(1)
        assertThat(cache.stored).isNull()

        val kept = MemoryCache(OwnCallAvailabilitySnapshot("me", OwnCallAvailability(now - 1_000L, now + 60_000L)))
        val repo = repository(cache = kept, clear = { refused(null, 500) })
        assertThat(repo.end()).isEqualTo(CallAvailabilityGestureOutcome.FAILED)
        assertThat(repo.own.value).isEqualTo(OwnCallAvailability(now - 1_000L, now + 60_000L))
    }

    @Test
    fun `mon statut pose sur un autre appareil se relit, et son absence efface le mien`() = runTest {
        val posed = repository(mine = { NetworkResult.Success(CallAvailabilityMineWire(true, since, until)) })
        assertThat(posed.loadMine()).isEqualTo(OwnCallAvailability(millis(since), millis(until)))
        val cache = MemoryCache(OwnCallAvailabilitySnapshot("me", OwnCallAvailability(now - 1_000L, now + 60_000L)))
        val ended = repository(cache = cache)
        assertThat(ended.loadMine()).isNull()
        assertThat(cache.stored).isNull()
        val offline = repository(cache = MemoryCache(OwnCallAvailabilitySnapshot("me", OwnCallAvailability(now - 1_000L, now + 60_000L))), mine = { refused(null, 0) })
        assertThat(offline.loadMine()).isNotNull()
    }

    @Test
    fun `le reglage par personne dit le niveau, un occupe garde l'interrupteur, un echec le rend`() = runTest {
        val sent = Sent()
        val repo = repository(sent, shared = false)
        assertThat(repo.personSettings("u2")).isEqualTo(CallAvailabilityPersonSettings(RelationLevel.FRIEND, shared = false))
        assertThat(repo.setShared("u2", true)).isEqualTo(CallAvailabilityShareOutcome.SAVED)
        assertThat(sent.shares).containsExactly("u2" to CallAvailabilityPersonSettingsBody(shared = true))
        assertThat(repository(setPerson = { _, _ -> refused("CALL_AVAILABILITY_BUSY", 503) }).setShared("u2", false))
            .isEqualTo(CallAvailabilityShareOutcome.BUSY)
        assertThat(repository(setPerson = { _, _ -> refused(null, 500) }).setShared("u2", false))
            .isEqualTo(CallAvailabilityShareOutcome.FAILED)
    }

    @Test
    fun `la deconnexion efface mon statut, disque compris`() = runTest {
        val cache = MemoryCache(OwnCallAvailabilitySnapshot("me", OwnCallAvailability(now - 1_000L, now + 60_000L)))
        val repo = repository(cache = cache)
        assertThat(repo.own.value).isNotNull()
        repo.clear()
        assertThat(repo.own.value).isNull()
        assertThat(cache.stored).isNull()
    }
}
