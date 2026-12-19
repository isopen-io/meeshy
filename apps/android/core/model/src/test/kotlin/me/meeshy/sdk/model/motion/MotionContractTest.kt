package me.meeshy.sdk.model.motion

import com.google.common.truth.Truth.assertThat
import java.time.Instant
import kotlinx.serialization.json.Json
import org.junit.Test

/** Les charges DESCENDANTES du mode de déplacement (#18742) se lisent tolérantes ; les corps MONTANTS sont exacts. */
class MotionContractTest {
    private val json = Json { ignoreUnknownKeys = true; explicitNulls = false; coerceInputValues = true; encodeDefaults = false }
    private val awa = "64b7f0c2a1b2c3d4e5f60718"
    private val since = "2026-11-30T08:10:00.000Z"
    private val expires = "2026-11-30T08:50:00.000Z"
    private fun ms(iso: String) = Instant.parse(iso).toEpochMilli()

    private fun stateJson(mode: String = "automotive") =
        """{"userId":"$awa","mode":"$mode","since":"$since","expiresAt":"$expires"}"""

    private fun updated(payload: String) = json.decodeFromString(MotionUpdatedWire.serializer(), payload).served()

    @Test
    fun `les cinq modes du contrat se lisent, un mode inconnu ne se lit pas`() {
        assertThat(MotionMode.entries.map { it.wire }).containsExactly("walking", "cycling", "automotive", "transit", "stationary").inOrder()
        assertThat(MotionMode.of("teleporting")).isNull()
        assertThat(MotionMode.of(null)).isNull()
    }

    @Test
    fun `motion updated porte le mode, son debut et son expiration`() {
        assertThat(updated("""{"userId":"$awa","state":${stateJson()}}"""))
            .isEqualTo(MotionEvent.Updated(MotionState(awa, MotionMode.AUTOMOTIVE, ms(since), ms(expires))))
    }

    @Test
    fun `un etat au mode inconnu retire l'etat precedent sans planter`() {
        assertThat(updated("""{"userId":"$awa","state":${stateJson("flying")}}""")).isEqualTo(MotionEvent.Cleared(awa))
    }

    @Test
    fun `un etat d'une autre personne que l'enveloppe ne passe pas, une enveloppe sans identite non plus`() {
        val other = "64b7f0c2a1b2c3d4e5f60719"
        assertThat(updated("""{"userId":"$other","state":${stateJson()}}""")).isNull()
        assertThat(updated("""{"state":{"mode":"walking"}}""")).isNull()
    }

    @Test
    fun `motion cleared retire, une identite vide ne passe pas`() {
        assertThat(json.decodeFromString(MotionClearedWire.serializer(), """{"userId":"$awa"}""").served()).isEqualTo(MotionEvent.Cleared(awa))
        assertThat(json.decodeFromString(MotionClearedWire.serializer(), """{"userId":"  "}""").served()).isNull()
    }

    @Test
    fun `le rattrapage ecarte un element illisible sans perdre les autres`() {
        val snapshot = json.decodeFromString(MotionSnapshotWire.serializer(), """{"items":[${stateJson("walking")},{"userId":"x","mode":"swimming"},42]}""")
        assertThat(snapshot.served(json).map { it.mode }).containsExactly(MotionMode.WALKING)
    }

    @Test
    fun `le rapport montant porte le mode et son debut, rien d'autre`() {
        val body = json.encodeToString(MotionReportBody.serializer(), MotionReportBody.of(MotionMode.CYCLING, ms(since)))
        assertThat(body).isEqualTo("""{"mode":"cycling","since":"2026-11-30T08:10:00Z"}""")
    }

    @Test
    fun `les corps de reglage sont stricts et ne taisent jamais leur valeur`() {
        assertThat(json.encodeToString(MotionEmitterSettingsBody.serializer(), MotionEmitterSettingsBody(false))).isEqualTo("""{"sharingEnabled":false}""")
        assertThat(json.encodeToString(MotionPersonSettingsBody.serializer(), MotionPersonSettingsBody(false))).isEqualTo("""{"shared":false}""")
    }

    @Test
    fun `un accord par personne absent se lit ferme, un reglage global absent reste inconnu`() {
        assertThat(json.decodeFromString(MotionPersonSettingsWire.serializer(), "{}").shared).isFalse()
        assertThat(json.decodeFromString(MotionEmitterSettingsWire.serializer(), "{}").sharingEnabled).isNull()
    }

    @Test
    fun `les refus distinguent ce qui ne passera jamais de ce qui se retente`() {
        assertThat(MotionRefusal.of("MOTION_REPORT_TOO_OLD")?.dropsReport).isTrue()
        assertThat(MotionRefusal.of("MOTION_REPORT_IN_FUTURE")?.dropsReport).isTrue()
        assertThat(MotionRefusal.of("MOTION_BUSY")?.dropsReport).isFalse()
        assertThat(MotionRefusal.of("NOPE")).isNull()
    }
}
