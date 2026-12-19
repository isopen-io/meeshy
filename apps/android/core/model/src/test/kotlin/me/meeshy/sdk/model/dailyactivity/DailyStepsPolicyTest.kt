package me.meeshy.sdk.model.dailyactivity

import com.google.common.truth.Truth.assertThat
import java.time.Instant
import java.time.ZoneId
import org.junit.Test

/**
 * MES PAS DU JOUR SUR L'APPAREIL (#18750) — les deux décisions PURES : le jour local et le delta du compteur cumulatif
 * (`TYPE_STEP_COUNTER`, depuis le démarrage), puis « faut-il envoyer ».
 */
class DailyStepsPolicyTest {
    private val paris = ZoneId.of("Europe/Paris")
    private val minute = 60_000L
    private val at = { iso: String -> Instant.parse(iso).toEpochMilli() }
    private val morning = at("2026-12-04T08:00:00Z")

    @Test
    fun `le jour est le jour LOCAL, pas celui d'UTC`() {
        assertThat(DailyStepsCounter.localDay(at("2026-12-04T23:30:00Z"), paris)).isEqualTo("2026-12-05")
        assertThat(DailyStepsCounter.localDay(at("2026-12-04T22:30:00Z"), paris)).isEqualTo("2026-12-04")
        assertThat(DailyStepsCounter.localDay(at("2026-12-04T23:30:00Z"), ZoneId.of("America/New_York"))).isEqualTo("2026-12-04")
    }

    @Test
    fun `la premiere lecture du jour pose la base, les suivantes comptent depuis elle`() {
        val first = DailyStepsCounter.read(null, "moi", counter = 50_000, nowMillis = morning, zone = paris)
        assertThat(first.steps).isEqualTo(0)
        val later = DailyStepsCounter.read(first.baseline, "moi", counter = 56_450, nowMillis = morning + 60 * minute, zone = paris)
        assertThat(later.day).isEqualTo("2026-12-04")
        assertThat(later.steps).isEqualTo(6_450)
    }

    @Test
    fun `un nouveau jour repart de zero, la veille n'est pas gardee`() {
        val yesterday = DailyStepsCounter.read(null, "moi", 50_000, morning, paris)
        val today = DailyStepsCounter.read(yesterday.baseline, "moi", 58_000, at("2026-12-05T08:00:00Z"), paris)
        assertThat(today.day).isEqualTo("2026-12-05")
        assertThat(today.steps).isEqualTo(0)
        assertThat(today.baseline.day).isEqualTo("2026-12-05")
    }

    @Test
    fun `un redemarrage du telephone garde les pas deja faits dans la journee`() {
        val first = DailyStepsCounter.read(null, "moi", 50_000, morning, paris)
        val beforeReboot = DailyStepsCounter.read(first.baseline, "moi", 53_000, morning + minute, paris)
        val afterReboot = DailyStepsCounter.read(beforeReboot.baseline, "moi", 400, morning + 2 * minute, paris)
        assertThat(afterReboot.steps).isEqualTo(3_400)
        val further = DailyStepsCounter.read(afterReboot.baseline, "moi", 1_000, morning + 3 * minute, paris)
        assertThat(further.steps).isEqualTo(4_000)
    }

    @Test
    fun `la base d'un autre compte ne compte pas, et le total reste dans les bornes du contrat`() {
        val other = DailyStepsCounter.read(null, "autre", 1_000, morning, paris)
        assertThat(DailyStepsCounter.read(other.baseline, "moi", 9_000, morning, paris).steps).isEqualTo(0)
        val base = DailyStepsCounter.read(null, "moi", 0, morning, paris)
        assertThat(DailyStepsCounter.read(base.baseline, "moi", 900_000, morning + minute, paris).steps).isEqualTo(DailyActivityContract.MAX_STEPS)
    }

    private fun reading(steps: Int, day: String = "2026-12-04") =
        DailyStepsReading(day, steps, StepsBaseline("moi", day, 0, 0, steps.toLong()))

    @Test
    fun `rien ne part hors session, au second plan, sans accord courant, capteur ou autorisation`() {
        assertThat(DailyStepsReportPolicy.mayReport(signedIn = true, foreground = true, consentCurrent = true, sensorAvailable = true, permissionGranted = true)).isTrue()
        assertThat(DailyStepsReportPolicy.mayReport(false, true, true, true, true)).isFalse()
        assertThat(DailyStepsReportPolicy.mayReport(true, false, true, true, true)).isFalse()
        assertThat(DailyStepsReportPolicy.mayReport(true, true, null, true, true)).isFalse()
        assertThat(DailyStepsReportPolicy.mayReport(true, true, false, true, true)).isFalse()
        assertThat(DailyStepsReportPolicy.mayReport(true, true, true, false, true)).isFalse()
        assertThat(DailyStepsReportPolicy.mayReport(true, true, true, true, false)).isFalse()
    }

    @Test
    fun `le premier rapport part arrondi a la centaine, sans distance, avec le fuseau`() {
        val report = DailyStepsReportPolicy.next(reading(6_480), lastSent = null, nowMillis = morning, zone = paris)
        assertThat(report).isEqualTo(DailyActivityReportBody("2026-12-04", 6_400, null, "Europe/Paris"))
    }

    @Test
    fun `une valeur arrondie inchangee ne part pas, une valeur changee attend quinze minutes`() {
        val sent = StepsSent("2026-12-04", 6_400, morning)
        assertThat(DailyStepsReportPolicy.next(reading(6_499), sent, morning + 30 * minute, paris)).isNull()
        assertThat(DailyStepsReportPolicy.next(reading(6_500), sent, morning + 14 * minute, paris)).isNull()
        assertThat(DailyStepsReportPolicy.next(reading(6_500), sent, morning + 15 * minute, paris)?.steps).isEqualTo(6_500)
    }

    @Test
    fun `un nouveau jour part sans attendre`() {
        val sent = StepsSent("2026-12-03", 6_400, morning)
        assertThat(DailyStepsReportPolicy.next(reading(0, "2026-12-04"), sent, morning + minute, paris)?.day).isEqualTo("2026-12-04")
    }

    @Test
    fun `apres l'envoi, pris ou lache est tenu pour dit, a retenter ou accord manquant ne change rien`() {
        val body = DailyActivityReportBody("2026-12-04", 6_400, null, "Europe/Paris")
        assertThat(DailyStepsReportPolicy.afterSend(null, body, DailyStepsSendOutcome.ACCEPTED, morning)).isEqualTo(StepsSent("2026-12-04", 6_400, morning))
        assertThat(DailyStepsReportPolicy.afterSend(null, body, DailyStepsSendOutcome.DROPPED, morning)).isEqualTo(StepsSent("2026-12-04", 6_400, morning))
        assertThat(DailyStepsReportPolicy.afterSend(null, body, DailyStepsSendOutcome.RETRY, morning)).isNull()
        assertThat(DailyStepsReportPolicy.afterSend(null, body, DailyStepsSendOutcome.CONSENT_REQUIRED, morning)).isNull()
        assertThat(DailyStepsSendOutcome.of(DailyActivityRefusal.WRONG_DAY)).isEqualTo(DailyStepsSendOutcome.DROPPED)
        assertThat(DailyStepsSendOutcome.of(DailyActivityRefusal.CONSENT_REQUIRED)).isEqualTo(DailyStepsSendOutcome.CONSENT_REQUIRED)
        assertThat(DailyStepsSendOutcome.of(DailyActivityRefusal.BUSY)).isEqualTo(DailyStepsSendOutcome.RETRY)
        assertThat(DailyStepsSendOutcome.of(null)).isEqualTo(DailyStepsSendOutcome.RETRY)
    }

    @Test
    fun `l'autorisation Activite physique ne se demande qu'a l'activation de l'accord, sur Android 10 et plus, capteur present`() {
        assertThat(DailyStepsPermissionRule.shouldRequest(sdkInt = 29, granted = false, sensorAvailable = true, activatingConsent = true)).isTrue()
        assertThat(DailyStepsPermissionRule.shouldRequest(28, false, true, true)).isFalse()
        assertThat(DailyStepsPermissionRule.shouldRequest(34, true, true, true)).isFalse()
        assertThat(DailyStepsPermissionRule.shouldRequest(34, false, false, true)).isFalse()
        assertThat(DailyStepsPermissionRule.shouldRequest(34, false, true, false)).isFalse()
    }
}
