package me.meeshy.sdk.model.sleep

import com.google.common.truth.Truth.assertThat
import java.time.Instant
import kotlinx.serialization.json.Json
import org.junit.Test

/** Les charges DESCENDANTES du sommeil déduit (#18740) se lisent tolérantes ; les corps MONTANTS sont exacts. */
class SleepContractTest {
    private val json = Json { ignoreUnknownKeys = true; explicitNulls = false; coerceInputValues = true; encodeDefaults = false }
    private val awa = "64b7f0c2a1b2c3d4e5f60718"
    private val since = "2026-11-29T22:40:00.000Z"
    private val expires = "2026-11-30T14:40:00.000Z"
    private fun ms(iso: String) = Instant.parse(iso).toEpochMilli()

    private fun stateJson(state: String = "asleep", source: String = "inferred") =
        """{"userId":"$awa","state":"$state","since":"$since","source":"$source","expiresAt":"$expires"}"""

    private fun updated(payload: String) = json.decodeFromString(SleepUpdatedWire.serializer(), payload).served()

    @Test
    fun `sleep updated porte l'etat, son debut, sa source, son expiration et l'annonce du reveil`() {
        val event = updated("""{"userId":"$awa","state":${stateJson("awake", "manual")},"announcement":{"kind":"woke","at":"2026-11-30T06:05:00.000Z"}}""")
        assertThat(event).isEqualTo(
            SleepEvent.Updated(
                SleepState(awa, SleepStateValue.AWAKE, ms(since), SleepSource.MANUAL, ms(expires)),
                SleepAnnouncement(SleepAnnouncementKind.WOKE, ms("2026-11-30T06:05:00Z")),
            ),
        )
    }

    @Test
    fun `une annonce d'un genre inconnu s'ignore et l'etat reste`() {
        val event = updated("""{"userId":"$awa","state":${stateJson()},"announcement":{"kind":"snored","at":"2026-11-30T06:05:00.000Z"}}""")
        assertThat(event?.announcement).isNull()
        assertThat(event?.state?.state).isEqualTo(SleepStateValue.ASLEEP)
    }

    @Test
    fun `une source inconnue se lit deduite, comme le schema serveur`() {
        assertThat(updated("""{"userId":"$awa","state":${stateJson(source = "watch")}}""")?.state?.source).isEqualTo(SleepSource.INFERRED)
    }

    @Test
    fun `un etat inconnu, sans date ou d'une autre personne est ecarte`() {
        assertThat(updated("""{"userId":"$awa","state":${stateJson(state = "napping")}}""")).isNull()
        assertThat(updated("""{"userId":"$awa","state":{"userId":"$awa","state":"asleep","since":"$since"}}""")).isNull()
        assertThat(updated("""{"userId":"other","state":${stateJson()}}""")).isNull()
    }

    @Test
    fun `sleep cleared retire l'etat, une identite vide est ecartee`() {
        assertThat(json.decodeFromString(SleepClearedWire.serializer(), """{"userId":"$awa"}""").served()).isEqualTo(SleepEvent.Cleared(awa))
        assertThat(json.decodeFromString(SleepClearedWire.serializer(), """{"userId":" "}""").served()).isNull()
    }

    @Test
    fun `le rattrapage ecarte un element illisible sans perdre les autres`() {
        val snapshot = json.decodeFromString(SleepSnapshotWire.serializer(), """{"items":[${stateJson()},{"userId":3},{"userId":"$awa"}]}""")
        assertThat(snapshot.served(json).map { it.userId }).containsExactly(awa)
    }

    @Test
    fun `un etat dont l'expiration est passee ne se lit plus`() {
        val state = SleepState(awa, SleepStateValue.ASLEEP, 0L, SleepSource.INFERRED, expiresAtMillis = 100L)
        assertThat(state.isLiveAt(99L)).isTrue()
        assertThat(state.isLiveAt(100L)).isFalse()
    }

    @Test
    fun `le rapport porte l'etat, son debut ISO et sa source, rien d'autre`() {
        val body = SleepReportBody.of(SleepStateValue.ASLEEP, ms(since), SleepSource.INFERRED)
        assertThat(json.encodeToString(SleepReportBody.serializer(), body))
            .isEqualTo("""{"state":"asleep","since":"2026-11-29T22:40:00Z","source":"inferred"}""")
    }

    @Test
    fun `l'accord envoie la version lue, le retrait n'envoie que le refus`() {
        assertThat(json.encodeToString(SleepConsentGrantBody.serializer(), SleepConsentGrantBody.of("2026-11-30")))
            .isEqualTo("""{"consented":true,"version":"2026-11-30"}""")
        assertThat(json.encodeToString(SleepConsentWithdrawBody.serializer(), SleepConsentWithdrawBody.of()))
            .isEqualTo("""{"consented":false}""")
    }

    @Test
    fun `l'accord ne vaut que date et donne sur la version courante`() {
        assertThat(SleepConsentWire("2026-11-30T08:00:00.000Z", "2026-11-30", "2026-11-30").served().isCurrent).isTrue()
        assertThat(SleepConsentWire("2026-11-30T08:00:00.000Z", "2026-10-01", "2026-11-30").served().isCurrent).isFalse()
        assertThat(SleepConsentWire(null, null, "2026-11-30").served().isCurrent).isFalse()
        assertThat(json.decodeFromString(SleepConsentWire.serializer(), "{}").served().currentVersion).isNull()
    }

    @Test
    fun `le partage par personne absent se lit ferme, jamais pre-coche`() {
        assertThat(json.decodeFromString(SleepPersonSettingsWire.serializer(), """{"userId":"$awa"}""").shared).isFalse()
        assertThat(json.encodeToString(SleepPersonSettingsBody.serializer(), SleepPersonSettingsBody(shared = false))).isEqualTo("""{"shared":false}""")
    }

    @Test
    fun `les refus de la passerelle se lisent par leur code`() {
        assertThat(SleepRefusal.of("SLEEP_CONSENT_REQUIRED")).isEqualTo(SleepRefusal.CONSENT_REQUIRED)
        assertThat(SleepRefusal.of("SLEEP_CONSENT_MINOR")).isEqualTo(SleepRefusal.MINOR)
        assertThat(SleepRefusal.of("SLEEP_CONSENT_VERSION_STALE")).isEqualTo(SleepRefusal.VERSION_STALE)
        assertThat(SleepRefusal.of("SLEEP_REPORT_TOO_OLD")).isEqualTo(SleepRefusal.TOO_OLD)
        assertThat(SleepRefusal.of("SLEEP_REPORT_IN_FUTURE")).isEqualTo(SleepRefusal.IN_FUTURE)
        assertThat(SleepRefusal.of("SLEEP_BUSY")).isEqualTo(SleepRefusal.BUSY)
        assertThat(SleepRefusal.of("NOPE")).isNull()
        assertThat(SleepRefusal.TOO_OLD.dropsReport).isTrue()
        assertThat(SleepRefusal.BUSY.dropsReport).isFalse()
    }
}
