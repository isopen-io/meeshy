package me.meeshy.sdk.relation

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import me.meeshy.sdk.model.ApiResponse
import me.meeshy.sdk.model.battery.BatteryPersonSettingsWire
import me.meeshy.sdk.model.fall.FallPersonSettingsWire
import me.meeshy.sdk.model.relation.GroupedPersonSettingsWire
import me.meeshy.sdk.model.relation.PersonSettingsDomain
import me.meeshy.sdk.model.relation.RelationLevel
import me.meeshy.sdk.net.ApiError
import me.meeshy.sdk.net.NetworkResult
import org.junit.Test

/** Mes réglages pour une personne, lus une fois pour toute sa fiche (#26646). */
class PersonSettingsReaderTest {

    private class Harness(scope: TestScope) {
        var served: NetworkResult<GroupedPersonSettingsWire> = NetworkResult.Success(GroupedPersonSettingsWire("u2"))
        var level: String? = "BLOOD"
        val asked = mutableListOf<Set<PersonSettingsDomain>>()
        var levelReads = 0
        val unitReads = mutableListOf<PersonSettingsDomain>()

        val reader = PersonSettingsReader(
            PersonSettingsSources(
                viewerId = { "me" },
                grouped = { _, domains ->
                    asked += domains
                    served
                },
                accessLevel = {
                    levelReads += 1
                    level
                },
            ),
            Json { ignoreUnknownKeys = true },
            StandardTestDispatcher(scope.testScheduler),
        )

        suspend fun battery() = reader.read("u2", PersonSettingsDomain.BATTERY, BatteryPersonSettingsWire.serializer()) {
            unitReads += PersonSettingsDomain.BATTERY
            ApiResponse(success = true, data = BatteryPersonSettingsWire("u2", receive = "none"))
        }

        suspend fun fall() = reader.read("u2", PersonSettingsDomain.FALL, FallPersonSettingsWire.serializer()) {
            unitReads += PersonSettingsDomain.FALL
            ApiResponse(success = true, data = FallPersonSettingsWire("u2"))
        }
    }

    private fun shared() = JsonObject(mapOf("shared" to JsonPrimitive(true), "receive" to JsonPrimitive("critical")))

    @Test
    fun `une fiche ouverte lit ses reglages et le niveau en une requete`() = runTest {
        val h = Harness(this)
        h.served = NetworkResult.Success(
            GroupedPersonSettingsWire("u2", "BLOOD", JsonObject(mapOf("battery" to shared(), "fall" to shared()))),
        )

        val battery = async { h.battery() }
        val fall = async { h.fall() }

        assertThat(battery.await()).isEqualTo(
            LeveledSettings(RelationLevel.BLOOD, BatteryPersonSettingsWire(shared = true, receive = "critical")),
        )
        assertThat(fall.await()?.value?.shared).isTrue()
        assertThat(h.asked).containsExactly(setOf(PersonSettingsDomain.BATTERY, PersonSettingsDomain.FALL))
        assertThat(h.levelReads).isEqualTo(0)
        assertThat(h.unitReads).isEmpty()
    }

    @Test
    fun `une passerelle qui ne groupe pas ne fait lire que ce que le lien ouvre`() = runTest {
        val h = Harness(this).apply { level = "CLOSE" }

        val served = listOf(async { h.battery() }, async { h.fall() }).awaitAll()

        assertThat(served.first()?.level).isEqualTo(RelationLevel.CLOSE)
        assertThat(served.last()).isNull()
        assertThat(h.unitReads).containsExactly(PersonSettingsDomain.BATTERY)

        h.battery()
        assertThat(h.asked).hasSize(1)
    }

    @Test
    fun `sans lien aucune route de reglage ne part`() = runTest {
        val h = Harness(this).apply { level = "PUBLIC" }

        assertThat(listOf(async { h.battery() }, async { h.fall() }).awaitAll()).containsExactly(null, null)
        assertThat(h.levelReads).isEqualTo(1)
        assertThat(h.unitReads).isEmpty()
    }

    @Test
    fun `un reseau coupe rend la section vide sans rien redemander`() = runTest {
        val h = Harness(this)
        listOf(ApiError("offline", "NETWORK"), ApiError("trop", "HTTP_429", httpStatus = 429)).forEach {
            h.served = NetworkResult.Failure(it)
            assertThat(h.battery()).isNull()
        }

        assertThat(h.levelReads).isEqualTo(0)
        assertThat(h.unitReads).isEmpty()
    }

    @Test
    fun `les interrupteurs et les sections d'une fiche Sang ne font qu'une requete, une ecriture la refait`() = runTest {
        val h = Harness(this)
        h.served = NetworkResult.Success(
            GroupedPersonSettingsWire("u2", "BLOOD", JsonObject(mapOf("battery" to shared())), talkieBlocked = true),
        )

        val switches = List(4) { async { h.reader.base("u2") } }
        val battery = async { h.battery() }
        assertThat(switches.awaitAll().map { it?.talkieBlocked }.toSet()).containsExactly(true)
        assertThat(battery.await()?.value?.shared).isTrue()
        assertThat(h.asked).containsExactly(setOf(PersonSettingsDomain.BATTERY))

        h.reader.writing("u2") { }
        h.reader.base("u2")
        assertThat(h.asked).containsExactly(setOf(PersonSettingsDomain.BATTERY), emptySet<PersonSettingsDomain>()).inOrder()
    }
}
