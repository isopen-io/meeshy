package me.meeshy.sdk.model.relation

import com.google.common.truth.Truth.assertThat
import java.time.Instant
import kotlinx.serialization.json.Json
import org.junit.Test

/**
 * L'heure d'arrivée d'un proche (#24710, moitié lecteur), iso `SharedLocationArrivalTests.swift` (#24806) : la passerelle
 * ne la sert qu'au lecteur à la précision exacte (#24706) ; le client la lit sans jamais faire tomber la position, la
 * vieillit avec elle, et l'efface dès qu'un envoi ne la porte plus.
 */
class SharedLocationArrivalTest {
    private val json = Json { ignoreUnknownKeys = true; isLenient = true; explicitNulls = false; coerceInputValues = true }
    private val t0 = Instant.parse("2026-12-19T10:00:00Z").toEpochMilli()

    private fun decode(arrival: String?, updatedAt: String = "2026-12-19T10:00:00Z"): SharedLocation? {
        val key = arrival?.let { ""","arrival":$it""" } ?: ""
        return json.decodeFromString(
            SharedLocationChangedWire.serializer(),
            """{"userId":"u2","latitude":48.85,"longitude":2.35,"precision":"exact","radiusMeters":10,"updatedAt":"$updatedAt","expiresAt":"2026-12-19T12:00:00Z"$key}""",
        ).served()
    }

    @Test
    fun `l'arrivee servie se lit avec la position`() {
        val decoded = decode("""{"arrivesAt":"2026-12-19T10:12:00Z","remainingMeters":2400}""")

        assertThat(decoded?.arrival).isEqualTo(SharedLocationArrival(arrivesAtMillis = t0 + 12 * 60_000L, remainingMeters = 2_400))
    }

    @Test
    fun `une arrivee illisible se lit absente sans faire tomber la position`() {
        listOf(
            """"demain"""",
            """{"arrivesAt":"pas une date","remainingMeters":10}""",
            """{"arrivesAt":"2026-12-19T10:12:00Z","remainingMeters":-1}""",
            """{"arrivesAt":"2026-12-19T10:12:00Z","remainingMeters":20037001}""",
            """{"arrivesAt":"2026-12-19T10:12:00Z","remainingMeters":12.5}""",
            """{"arrivesAt":"2026-12-19T10:12:00Z"}""",
            "null",
        ).forEach { wire ->
            val decoded = decode(wire)
            assertThat(decoded).isNotNull()
            assertThat(decoded?.arrival).isNull()
        }
        assertThat(decode(null)?.arrival).isNull()
    }

    @Test
    fun `la minute entamee compte, l'heure passee se dit zero, jamais un temps negatif`() {
        val arrival = SharedLocationArrival(arrivesAtMillis = t0 + 11 * 60_000L + 1L, remainingMeters = 2_400)

        assertThat(arrival.shown(updatedAtMillis = t0, nowMillis = t0)).isEqualTo(SharedLocationShownArrival(minutes = 12, meters = 2_400))
        assertThat(arrival.shown(updatedAtMillis = t0 + 11 * 60_000L, nowMillis = t0 + 11 * 60_000L + 1L)).isEqualTo(SharedLocationShownArrival(0, 2_400))
        val late = SharedLocationArrival(arrivesAtMillis = t0 - 60_000L, remainingMeters = 30)
        assertThat(late.shown(updatedAtMillis = t0, nowMillis = t0)).isEqualTo(SharedLocationShownArrival(0, 30))
    }

    @Test
    fun `une position de cinq minutes ou plus ne dit plus son heure d'arrivee`() {
        val arrival = SharedLocationArrival(arrivesAtMillis = t0 + 3_600_000L, remainingMeters = 9_000)

        assertThat(arrival.shown(updatedAtMillis = t0, nowMillis = t0 + 299_999L)).isNotNull()
        assertThat(arrival.shown(updatedAtMillis = t0, nowMillis = t0 + 300_000L)).isNull()
    }

    @Test
    fun `l'arrivee traverse le magasin jusqu'a l'epingle, et un envoi sans elle l'efface`() {
        val withArrival = decode("""{"arrivesAt":"2026-12-19T10:12:00Z","remainingMeters":2400}""")!!
        val first = SharedLocationsState().receive(withArrival, viewerId = "me", nowMillis = t0)
        val pin = SharedLocationsMap.pins(first.byUser, emptyMap()).single()

        assertThat(pin.shownArrival(t0)).isEqualTo(SharedLocationShownArrival(12, 2_400))
        assertThat(pin.shownArrival(t0 + 300_000L)).isNull()

        val without = decode(null, updatedAt = "2026-12-19T10:01:00Z")!!
        val second = first.receive(without, viewerId = "me", nowMillis = t0 + 60_000L)
        assertThat(second.byUser.getValue("u2").arrival).isNull()
        assertThat(SharedLocationsMap.pins(second.byUser, emptyMap()).single().shownArrival(t0 + 60_000L)).isNull()
    }
}
