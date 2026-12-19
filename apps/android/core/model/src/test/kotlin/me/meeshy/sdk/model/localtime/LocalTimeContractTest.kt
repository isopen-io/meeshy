package me.meeshy.sdk.model.localtime

import com.google.common.truth.Truth.assertThat
import java.time.Instant
import kotlinx.serialization.json.Json
import org.junit.Test

/** Les charges DESCENDANTES de l'heure locale (#18739) se lisent tolérantes : un hors-contrat est écarté, jamais fatal. */
class LocalTimeContractTest {
    private val json = Json { ignoreUnknownKeys = true; explicitNulls = false; coerceInputValues = true }
    private val awa = "64b7f0c2a1b2c3d4e5f60718"

    private fun updated(payload: String) = json.decodeFromString(LocalTimeUpdatedWire.serializer(), payload).served()

    @Test
    fun `local-time updated porte le fuseau et l'annonce d'un changement`() {
        val event = updated(
            """{"userId":"$awa","state":{"userId":"$awa","timeZone":"Asia/Tokyo"},"announcement":{"kind":"changed","at":"2026-11-30T10:00:00.000Z"}}""",
        )
        assertThat(event).isEqualTo(
            LocalTimeEvent.Updated(
                LocalTimeState(awa, "Asia/Tokyo"),
                LocalTimeAnnouncement(LocalTimeAnnouncementKind.CHANGED, Instant.parse("2026-11-30T10:00:00Z").toEpochMilli()),
            ),
        )
    }

    @Test
    fun `une annonce d'un genre inconnu s'ignore, l'etat reste`() {
        val event = updated("""{"userId":"$awa","state":{"userId":"$awa","timeZone":"Asia/Tokyo"},"announcement":{"kind":"teleported","at":"2026-11-30T10:00:00.000Z"}}""")
        assertThat(event).isEqualTo(LocalTimeEvent.Updated(LocalTimeState(awa, "Asia/Tokyo"), null))
    }

    @Test
    fun `un etat sans fuseau ou d'une autre personne est ecarte`() {
        assertThat(updated("""{"userId":"$awa","state":{"userId":"$awa"}}""")).isNull()
        assertThat(updated("""{"userId":"$awa","state":{"userId":"$awa","timeZone":"  "}}""")).isNull()
        assertThat(updated("""{"userId":"other","state":{"userId":"$awa","timeZone":"Asia/Tokyo"}}""")).isNull()
    }

    @Test
    fun `local-time cleared retire l'entree`() {
        val event = json.decodeFromString(LocalTimeClearedWire.serializer(), """{"userId":"$awa"}""").served()
        assertThat(event).isEqualTo(LocalTimeEvent.Cleared(awa))
        assertThat(json.decodeFromString(LocalTimeClearedWire.serializer(), "{}").served()).isNull()
    }

    @Test
    fun `le rattrapage ecarte l'element illisible sans perdre les autres`() {
        val snapshot = json.decodeFromString(
            LocalTimeSnapshotWire.serializer(),
            """{"items":[{"userId":"$awa","timeZone":"Asia/Tokyo"},{"userId":3},{"timeZone":"Europe/Paris"}]}""",
        )
        assertThat(snapshot.served(json)).containsExactly(LocalTimeState(awa, "Asia/Tokyo"))
    }

    @Test
    fun `les corps montants portent un champ, et rien d'autre`() {
        val encoder = Json { encodeDefaults = false }
        assertThat(encoder.encodeToString(LocalTimeReportBody.serializer(), LocalTimeReportBody("Asia/Tokyo"))).isEqualTo("""{"timeZone":"Asia/Tokyo"}""")
        assertThat(encoder.encodeToString(LocalTimeEmitterSettingsBody.serializer(), LocalTimeEmitterSettingsBody(true))).isEqualTo("""{"sharingEnabled":true}""")
    }

    @Test
    fun `un reglage absent se lit partage`() {
        assertThat(json.decodeFromString(LocalTimeEmitterSettingsWire.serializer(), "{}").sharingEnabled).isTrue()
    }
}
