package me.meeshy.sdk.model.dailyactivity

import com.google.common.truth.Truth.assertThat
import java.io.File
import java.time.Instant
import kotlinx.serialization.json.Json
import org.junit.Test

/**
 * Le décodeur de MES PAS DU JOUR (#18750, SAN-04), nourri des charges telles que la passerelle les émet
 * (`activityRelay.ts` → `activity:updated` / `activity:cleared`, `GET /relations/activity`, `/me/device/activity`) et
 * traversant la VRAIE couche de désérialisation, avec la configuration `Json` du client réseau.
 */
class DailyActivityContractTest {
    private val json = Json {
        ignoreUnknownKeys = true
        isLenient = true
        explicitNulls = false
        coerceInputValues = true
        encodeDefaults = false
    }

    private val awa = "64b7f0c2a1b2c3d4e5f60718"
    private val updated = "2026-12-04T14:10:00.000Z"
    private val expires = "2026-12-05T01:00:00.000Z"
    private val millis = { iso: String -> Instant.parse(iso).toEpochMilli() }
    private val state = """{"userId":"$awa","day":"2026-12-04","steps":6400,"distanceMeters":4200,"updatedAt":"$updated","expiresAt":"$expires"}"""

    private fun updatedEvent(raw: String) = json.decodeFromString(DailyActivityUpdatedWire.serializer(), raw).served()

    private fun cleared(raw: String) = json.decodeFromString(DailyActivityClearedWire.serializer(), raw).served()

    @Test
    fun `activity updated se lit avec ses pas, sa distance, son jour et ses heures`() {
        val event = updatedEvent("""{"userId":"$awa","state":$state}""") as DailyActivityEvent.Updated
        assertThat(event.state).isEqualTo(DailyActivityState(awa, "2026-12-04", 6400, 4200, millis(updated), millis(expires)))
    }

    @Test
    fun `une distance absente reste absente, jamais estimee`() {
        val raw = """{"userId":"$awa","state":{"userId":"$awa","day":"2026-12-04","steps":6400,"updatedAt":"$updated","expiresAt":"$expires"}}"""
        assertThat((updatedEvent(raw) as DailyActivityEvent.Updated).state.distanceMeters).isNull()
    }

    @Test
    fun `un etat illisible retire l'etat tenu de la personne nommee`() {
        val cases = listOf(
            """{"userId":"$awa","state":{"userId":"$awa","day":"hier","steps":6400,"updatedAt":"$updated","expiresAt":"$expires"}}""",
            """{"userId":"$awa","state":{"userId":"$awa","day":"2026-12-04","steps":-3,"updatedAt":"$updated","expiresAt":"$expires"}}""",
            """{"userId":"$awa","state":{"userId":"$awa","day":"2026-12-04","updatedAt":"$updated","expiresAt":"$expires"}}""",
            """{"userId":"$awa","state":{"userId":"$awa","day":"2026-12-04","steps":6400,"updatedAt":"midi","expiresAt":"$expires"}}""",
            """{"userId":"$awa","state":{"userId":"autre","day":"2026-12-04","steps":6400,"updatedAt":"$updated","expiresAt":"$expires"}}""",
            """{"userId":"$awa","state":"beaucoup"}""",
            """{"userId":"$awa"}""",
        )
        cases.forEach { assertThat(updatedEvent(it)).isEqualTo(DailyActivityEvent.Cleared(awa)) }
    }

    @Test
    fun `une charge sans personne nommee n'atteint rien`() {
        assertThat(updatedEvent("""{"state":$state}""")).isNull()
        assertThat(cleared("""{"userId":"  "}""")).isNull()
        assertThat(cleared("""{"userId":"$awa","reason":"inconnue"}""")).isEqualTo(DailyActivityEvent.Cleared(awa))
    }

    @Test
    fun `le rattrapage ecarte un element illisible sans perdre les autres`() {
        val raw = """{"items":[$state,{"userId":"x"},"bruit"]}"""
        val items = json.decodeFromString(DailyActivitySnapshotWire.serializer(), raw).served(json)
        assertThat(items.map { it.userId }).containsExactly(awa)
    }

    @Test
    fun `l'accord n'est courant que date et donne sur la version en vigueur`() {
        assertThat(DailyActivityConsent("2026-12-04T10:00:00Z", "2026-12-04", "2026-12-04").isCurrent).isTrue()
        assertThat(DailyActivityConsent("2026-12-04T10:00:00Z", "2026-11-01", "2026-12-04").isCurrent).isFalse()
        assertThat(DailyActivityConsent(null, null, "2026-12-04").isCurrent).isFalse()
        val wire = json.decodeFromString(DailyActivityConsentWire.serializer(), """{"consentedAt":null,"consentVersion":null,"currentVersion":"2026-12-04"}""")
        assertThat(wire.served()).isEqualTo(DailyActivityConsent(null, null, "2026-12-04"))
    }

    @Test
    fun `les corps envoyes sont ceux du schema strict, et rien d'autre`() {
        assertThat(json.encodeToString(DailyActivityConsentGrantBody.serializer(), DailyActivityConsentGrantBody.of("2026-12-04")))
            .isEqualTo("""{"consented":true,"version":"2026-12-04"}""")
        assertThat(json.encodeToString(DailyActivityConsentWithdrawBody.serializer(), DailyActivityConsentWithdrawBody.of()))
            .isEqualTo("""{"consented":false}""")
        assertThat(json.encodeToString(DailyActivityPersonSettingsBody.serializer(), DailyActivityPersonSettingsBody(shared = false)))
            .isEqualTo("""{"shared":false}""")
        assertThat(json.encodeToString(DailyActivityReportBody.serializer(), DailyActivityReportBody("2026-12-04", 6400, null, "Europe/Paris")))
            .isEqualTo("""{"day":"2026-12-04","steps":6400,"timezone":"Europe/Paris"}""")
        assertThat(json.encodeToString(DailyActivityReportBody.serializer(), DailyActivityReportBody("2026-12-04", 6400, 4200, "Europe/Paris")))
            .isEqualTo("""{"day":"2026-12-04","steps":6400,"distanceMeters":4200,"timezone":"Europe/Paris"}""")
    }

    @Test
    fun `les refus nommes par la passerelle se reconnaissent`() {
        assertThat(DailyActivityRefusal.of("ACTIVITY_CONSENT_REQUIRED")).isEqualTo(DailyActivityRefusal.CONSENT_REQUIRED)
        assertThat(DailyActivityRefusal.of("ACTIVITY_CONSENT_MINOR")).isEqualTo(DailyActivityRefusal.MINOR)
        assertThat(DailyActivityRefusal.of("ACTIVITY_CONSENT_VERSION_STALE")).isEqualTo(DailyActivityRefusal.VERSION_STALE)
        assertThat(DailyActivityRefusal.of("ACTIVITY_BUSY")).isEqualTo(DailyActivityRefusal.BUSY)
        assertThat(DailyActivityRefusal.of("ACTIVITY_REPORT_WRONG_DAY")).isEqualTo(DailyActivityRefusal.WRONG_DAY)
        assertThat(DailyActivityRefusal.of("AUTRE")).isNull()
    }

    @Test
    fun `une exclusion occupee est deja ecrite, elle se retente sans revenir en arriere`() {
        assertThat(DailyActivityShareOutcome.of(succeeded = true, refusal = null)).isEqualTo(DailyActivityShareOutcome.SAVED)
        assertThat(DailyActivityShareOutcome.of(false, DailyActivityRefusal.BUSY)).isEqualTo(DailyActivityShareOutcome.BUSY)
        assertThat(DailyActivityShareOutcome.BUSY.keepsSwitch).isTrue()
        assertThat(DailyActivityShareOutcome.of(false, null)).isEqualTo(DailyActivityShareOutcome.FAILED)
        assertThat(DailyActivityShareOutcome.FAILED.keepsSwitch).isFalse()
    }

    @Test
    fun `l'accuse et le reglage par personne se lisent, absents fermes`() {
        val ack = json.decodeFromString(DailyActivityReportAckWire.serializer(), """{"recorded":true,"steps":6400}""")
        assertThat(ack).isEqualTo(DailyActivityReportAckWire(recorded = true, steps = 6400, distanceMeters = null))
        val person = json.decodeFromString(DailyActivityPersonSettingsWire.serializer(), """{"userId":"$awa","lockedByLevel":false}""")
        assertThat(person.shared).isFalse()
    }

    @Test
    fun `les bornes et la grace sont celles du contrat TypeScript`() {
        val source = sharedText("packages/shared/types/activity.ts")
        assertThat(configValue(source, "maxSteps")).isEqualTo(DailyActivityContract.MAX_STEPS)
        assertThat(configValue(source, "stepsGranularity")).isEqualTo(DailyActivityContract.STEPS_GRANULARITY)
        assertThat(configValue(source, "graceAfterMidnightMinutes")).isEqualTo(DailyActivityContract.GRACE_AFTER_MIDNIGHT_MINUTES)
    }

    private fun configValue(source: String, key: String): Int =
        requireNotNull(Regex("\\b$key: ([\\d_]+),").find(source)) { "repère $key" }.groupValues[1].replace("_", "").toInt()

    private fun sharedText(path: String): String {
        var dir: File? = File(".").absoluteFile
        while (dir != null) {
            val candidate = File(dir, path)
            if (candidate.isFile) return candidate.readText()
            dir = dir.parentFile
        }
        throw AssertionError("Fichier partagé introuvable : $path")
    }
}
