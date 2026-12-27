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
import me.meeshy.sdk.model.battery.BatteryEmitterSettings
import me.meeshy.sdk.model.localtime.LocalTimeEmitterSettingsWire
import me.meeshy.sdk.model.relation.GroupedOwnSettingsWire
import me.meeshy.sdk.model.relation.OwnSettingsDomain
import me.meeshy.sdk.net.ApiError
import me.meeshy.sdk.net.NetworkResult
import org.junit.Test

/** Mes réglages de partage, lus une fois pour toute la page Moi (#26646). */
class OwnSettingsReaderTest {

    private class Harness(scope: TestScope) {
        var served: NetworkResult<GroupedOwnSettingsWire> = NetworkResult.Success(GroupedOwnSettingsWire())
        val asked = mutableListOf<Set<OwnSettingsDomain>>()
        val unitReads = mutableListOf<OwnSettingsDomain>()

        val reader = OwnSettingsReader(
            viewerId = { "me" },
            grouped = { domains ->
                asked += domains
                served
            },
            json = Json { ignoreUnknownKeys = true },
            dispatcher = StandardTestDispatcher(scope.testScheduler),
        )

        suspend fun battery() = reader.read(OwnSettingsDomain.BATTERY, BatteryEmitterSettings.serializer()) {
            unitReads += OwnSettingsDomain.BATTERY
            ApiResponse(success = true, data = BatteryEmitterSettings(sharingEnabled = true))
        }

        suspend fun localTime() = reader.read(OwnSettingsDomain.TIME_ZONE, LocalTimeEmitterSettingsWire.serializer()) {
            unitReads += OwnSettingsDomain.TIME_ZONE
            ApiResponse(success = true, data = LocalTimeEmitterSettingsWire(sharingEnabled = true))
        }
    }

    private suspend fun TestScope.open(h: Harness) = listOf(async { h.battery() }, async { h.localTime() }).awaitAll()

    private fun off() = JsonObject(mapOf("sharingEnabled" to JsonPrimitive(false)))

    private fun refused(status: Int?, code: String?) = NetworkResult.Failure(ApiError("refused", httpStatus = status, code = code))

    @Test
    fun `la page Moi lit ses reglages en une requete`() = runTest {
        val h = Harness(this)
        h.served = NetworkResult.Success(GroupedOwnSettingsWire(JsonObject(mapOf("battery" to off(), "time-zone" to off()))))

        val served = open(h)

        assertThat(served).containsExactly(
            NetworkResult.Success(BatteryEmitterSettings(sharingEnabled = false)),
            NetworkResult.Success(LocalTimeEmitterSettingsWire(sharingEnabled = false)),
        ).inOrder()
        assertThat(h.asked).containsExactly(setOf(OwnSettingsDomain.BATTERY, OwnSettingsDomain.TIME_ZONE))
        assertThat(h.unitReads).isEmpty()
    }

    @Test
    fun `un bloc absent se lit par sa route`() = runTest {
        val h = Harness(this)
        h.served = NetworkResult.Success(GroupedOwnSettingsWire(JsonObject(mapOf("battery" to off()))))

        open(h)

        assertThat(h.unitReads).containsExactly(OwnSettingsDomain.TIME_ZONE)
    }

    @Test
    fun `une passerelle sans cette route n'est interrogee qu'une fois`() = runTest {
        val h = Harness(this)
        h.served = refused(404, "HTTP_404")

        open(h)
        open(h)

        assertThat(h.asked).hasSize(1)
        assertThat(h.unitReads).hasSize(4)
    }

    @Test
    fun `une panne de la route ne la condamne pas`() = runTest {
        val h = Harness(this)
        h.served = refused(503, "HTTP_503")

        open(h)
        open(h)

        assertThat(h.asked).hasSize(2)
        assertThat(h.unitReads).hasSize(4)
    }

    @Test
    fun `sans reseau, aucune requete de plus ne part`() = runTest {
        val h = Harness(this)
        h.served = refused(null, "NETWORK")

        assertThat(open(h)).containsExactly(h.served, h.served)
        assertThat(h.unitReads).isEmpty()
    }

    @Test
    fun `un reglage demande seul lit sa route, comme avant`() = runTest {
        val h = Harness(this)

        assertThat(h.battery()).isEqualTo(NetworkResult.Success(BatteryEmitterSettings(sharingEnabled = true)))

        assertThat(h.asked).isEmpty()
        assertThat(h.unitReads).containsExactly(OwnSettingsDomain.BATTERY)
    }
}
