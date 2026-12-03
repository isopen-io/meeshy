package me.meeshy.sdk.model.blooddistance

import com.google.common.truth.Truth.assertThat
import java.time.Instant
import kotlinx.serialization.json.Json
import org.junit.Test

/** Les charges DESCENDANTES de la distance d'un Sang (#18752) se lisent tolérantes : un palier inconnu RETIRE l'état tenu. */
class BloodDistanceContractTest {
    private val json = Json { ignoreUnknownKeys = true; explicitNulls = false; coerceInputValues = true }
    private val awa = "64b7f0c2a1b2c3d4e5f60718"
    private val measured = "2026-11-30T08:10:00.000Z"
    private val expires = "2026-11-30T09:10:00.000Z"
    private fun ms(iso: String) = Instant.parse(iso).toEpochMilli()

    private fun stateJson(meters: Int = 3200, bucket: String = "km") =
        """{"userId":"$awa","distance":{"meters":$meters,"bucket":"$bucket"},"measuredAt":"$measured","expiresAt":"$expires"}"""

    private fun updated(payload: String) = json.decodeFromString(BloodDistanceUpdatedWire.serializer(), payload).served()

    @Test
    fun `les trois paliers du contrat se lisent, un palier inconnu ne se lit pas`() {
        assertThat(BloodDistanceBucket.entries.map { it.wire }).containsExactly("near", "meters", "km").inOrder()
        assertThat(BloodDistanceBucket.of("miles")).isNull()
        assertThat(BloodDistanceBucket.of(null)).isNull()
    }

    @Test
    fun `blood-distance updated porte la distance arrondie, sa mesure et son expiration`() {
        assertThat(updated("""{"userId":"$awa","state":${stateJson()}}"""))
            .isEqualTo(BloodDistanceEvent.Updated(BloodDistanceState(awa, BloodDistance(3200, BloodDistanceBucket.KM), ms(measured), ms(expires))))
    }

    @Test
    fun `un palier inconnu ou des metres illisibles retirent l'etat precedent sans planter`() {
        assertThat(updated("""{"userId":"$awa","state":${stateJson(bucket = "leagues")}}""")).isEqualTo(BloodDistanceEvent.Cleared(awa))
        assertThat(updated("""{"userId":"$awa","state":${stateJson(meters = -100)}}""")).isEqualTo(BloodDistanceEvent.Cleared(awa))
        assertThat(updated("""{"userId":"$awa","state":{"userId":"$awa","distance":{"bucket":"km"},"measuredAt":"$measured","expiresAt":"$expires"}}"""))
            .isEqualTo(BloodDistanceEvent.Cleared(awa))
        assertThat(updated("""{"userId":"$awa","state":{"userId":"$awa","distance":{"meters":300,"bucket":"meters"},"measuredAt":"hier","expiresAt":"$expires"}}"""))
            .isEqualTo(BloodDistanceEvent.Cleared(awa))
    }

    @Test
    fun `un etat d'une autre personne que l'enveloppe ne passe pas, une enveloppe sans identite non plus`() {
        val other = "64b7f0c2a1b2c3d4e5f60719"
        assertThat(updated("""{"userId":"$other","state":${stateJson()}}""")).isNull()
        assertThat(updated("""{"state":{"distance":{"meters":0,"bucket":"near"}}}""")).isNull()
    }

    @Test
    fun `blood-distance cleared retire, une identite vide ne passe pas`() {
        assertThat(json.decodeFromString(BloodDistanceClearedWire.serializer(), """{"userId":"$awa"}""").served())
            .isEqualTo(BloodDistanceEvent.Cleared(awa))
        assertThat(json.decodeFromString(BloodDistanceClearedWire.serializer(), """{"userId":" "}""").served()).isNull()
    }

    @Test
    fun `le rattrapage ecarte un element illisible sans perdre les autres`() {
        val snapshot = json.decodeFromString(
            BloodDistanceSnapshotWire.serializer(),
            """{"items":[${stateJson(400, "meters")},{"userId":"x","distance":{"meters":1,"bucket":"parsec"}},42]}""",
        )
        assertThat(snapshot.served(json).map { it.distance }).containsExactly(BloodDistance(400, BloodDistanceBucket.METERS))
    }

    @Test
    fun `un etat n'est plus vivant a son expiration`() {
        val state = BloodDistanceState(awa, BloodDistance(0, BloodDistanceBucket.NEAR), 0L, 1_000L)
        assertThat(state.isLiveAt(999L)).isTrue()
        assertThat(state.isLiveAt(1_000L)).isFalse()
    }
}
