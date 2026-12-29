package me.meeshy.sdk.relation

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.filter
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import me.meeshy.sdk.model.ApiResponse
import me.meeshy.sdk.model.battery.BatterySnapshotWire
import me.meeshy.sdk.model.relation.RelationLevel
import me.meeshy.sdk.model.relation.RelativeStateKind
import me.meeshy.sdk.model.relation.RelativeStatesWire
import me.meeshy.sdk.model.sleep.SleepSnapshotWire
import me.meeshy.sdk.net.ApiError
import me.meeshy.sdk.net.NetworkResult
import me.meeshy.sdk.net.runsWithoutReplay
import org.junit.Test

/** Le rattrapage unique des états de proches (#26644, #26659) : combien de requêtes, lesquelles, et quand aucune. */
class RelativeStatesReaderTest {

    private class Harness(scope: TestScope) {
        val connected = MutableStateFlow(false)
        val raises = MutableSharedFlow<CircleRaise>(extraBufferCapacity = 8)
        var levels: Collection<RelationLevel>? = listOf(RelationLevel.BLOOD)
        var answer: (Set<RelativeStateKind>) -> NetworkResult<RelativeStatesWire> = { kinds ->
            NetworkResult.Success(RelativeStatesWire(JsonObject(kinds.associate { it.wire to people("a") })))
        }
        val asked = mutableListOf<Set<RelativeStateKind>>()
        val unitReads = mutableListOf<RelativeStateKind>()
        val replayable = mutableListOf<String>()

        private fun note(read: String) {
            if (!runsWithoutReplay) replayable += read
        }

        val reader = RelativeStatesReader(
            RelativeStatesSources(
                connected = connected,
                raises = raises,
                viewerId = { "me" },
                viewerRole = { "USER" },
                levels = { note("levels"); levels },
                aggregate = { kinds ->
                    note("states")
                    asked += kinds
                    answer(kinds)
                },
            ),
            Json { ignoreUnknownKeys = true },
            StandardTestDispatcher(scope.testScheduler),
        )

        suspend fun battery(): Int? =
            reader.read(RelativeStateKind.BATTERY, BatterySnapshotWire.serializer()) {
                note("battery")
                unitReads += RelativeStateKind.BATTERY
                ApiResponse(success = true, data = BatterySnapshotWire(listOf(JsonPrimitive("u"), JsonPrimitive("u"))))
            }?.items?.size

        suspend fun sleep(): Int? =
            reader.read(RelativeStateKind.SLEEP, SleepSnapshotWire.serializer()) {
                unitReads += RelativeStateKind.SLEEP
                ApiResponse(success = true, data = SleepSnapshotWire(emptyList()))
            }?.items?.size

        private fun people(vararg ids: String) = JsonObject(mapOf("items" to JsonArray(ids.map(::JsonPrimitive))))
    }

    @Test
    fun `deux magasins, une seule lecture d'etats, aucune route unitaire`() = runTest {
        val h = Harness(this)

        val served = listOf(async { h.battery() }, async { h.sleep() }).awaitAll()

        assertThat(served).containsExactly(1, 1)
        assertThat(h.asked).containsExactly(setOf(RelativeStateKind.BATTERY, RelativeStateKind.SLEEP))
        assertThat(h.unitReads).isEmpty()
    }

    @Test
    fun `aucune lecture du rattrapage n'est rejouee sur un refus, la route unitaire comprise`() = runTest {
        val h = Harness(this).apply { answer = { NetworkResult.Success(RelativeStatesWire(JsonObject(emptyMap()))) } }

        h.battery()

        assertThat(h.asked).hasSize(1)
        assertThat(h.unitReads).containsExactly(RelativeStateKind.BATTERY)
        assertThat(h.replayable).isEmpty()
    }

    @Test
    fun `sans lien au plancher rien ne part et le magasin se vide`() = runTest {
        val h = Harness(this).apply { levels = listOf(RelationLevel.FRIEND) }

        assertThat(h.battery()).isEqualTo(0)
        assertThat(h.asked).isEmpty()
        assertThat(h.unitReads).isEmpty()
    }

    @Test
    fun `une passerelle sans agregat est retenue, les routes unitaires prennent le relais`() = runTest {
        val h = Harness(this).apply { answer = { NetworkResult.Failure(ApiError("absent", "HTTP_404", httpStatus = 404)) } }

        assertThat(h.battery()).isEqualTo(2)
        assertThat(h.battery()).isEqualTo(2)
        assertThat(h.asked).hasSize(1)
        assertThat(h.unitReads).hasSize(2)
    }

    @Test
    fun `une limite atteinte ou un reseau coupe n'ajoute aucune requete et garde l'ecran`() = runTest {
        val h = Harness(this)
        listOf(
            ApiError("trop", "HTTP_429", httpStatus = 429),
            ApiError("session", "HTTP_401", httpStatus = 401),
            ApiError("offline", "NETWORK"),
        ).forEach { refusal ->
            h.answer = { NetworkResult.Failure(refusal) }
            assertThat(h.battery()).isNull()
        }
        assertThat(h.unitReads).isEmpty()
    }

    @Test
    fun `une panne de l'agregat ne prive pas le magasin de sa route`() = runTest {
        val h = Harness(this).apply { answer = { NetworkResult.Failure(ApiError("panne", "HTTP_500", httpStatus = 500)) } }

        assertThat(h.battery()).isEqualTo(2)
        assertThat(h.battery()).isEqualTo(2)
        assertThat(h.asked).hasSize(2)
    }

    @Test
    fun `un etat se rattrape a chaque connexion et quand un lien vient de l'ouvrir`() = runTest {
        val h = Harness(this)
        var catchUps = 0
        backgroundScope.launch {
            h.reader.catchUps(RelativeStateKind.BATTERY).distinctUntilChanged().filter { it }.collect { catchUps++ }
        }
        testScheduler.runCurrent()
        assertThat(catchUps).isEqualTo(0)

        h.connected.value = true
        testScheduler.runCurrent()
        assertThat(catchUps).isEqualTo(1)

        h.raises.emit(CircleRaise("a", RelationLevel.PUBLIC, RelationLevel.FRIEND))
        testScheduler.runCurrent()
        assertThat(catchUps).isEqualTo(1)

        h.raises.emit(CircleRaise("a", RelationLevel.FRIEND, RelationLevel.CLOSE))
        testScheduler.runCurrent()
        assertThat(catchUps).isEqualTo(2)

        h.connected.value = false
        testScheduler.runCurrent()
        h.connected.value = true
        testScheduler.runCurrent()
        assertThat(catchUps).isEqualTo(3)
    }
}
