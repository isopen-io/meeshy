package me.meeshy.sdk.model.dailyactivity

import java.time.Instant
import java.time.ZoneId
import kotlinx.serialization.Serializable

/**
 * La base du jour, gardée sur l'appareil POUR LA JOURNÉE SEULEMENT : le compteur cumulatif (`Sensor.TYPE_STEP_COUNTER`,
 * depuis le démarrage) lu à la première lecture du jour, les pas d'avant un redémarrage, et la dernière valeur lue. Un
 * nouveau jour la remplace ; aucune veille n'est gardée.
 */
@Serializable
public data class StepsBaseline(
    val viewerId: String,
    val day: String,
    val counterAtStart: Long,
    /** Les pas du jour faits avant un redémarrage du téléphone (le compteur repart alors de zéro). */
    val carried: Int,
    val lastCounter: Long,
)

/** Une lecture : le jour local, les pas du jour (bornés au contrat), et la base à garder. */
public data class DailyStepsReading(val day: String, val steps: Int, val baseline: StepsBaseline)

/**
 * LE DELTA DEPUIS LE DÉBUT DU JOUR (#18750) — PUR. Sans Health Connect, le capteur n'a aucun historique : la journée
 * compte depuis la PREMIÈRE lecture du jour (premier plan), jamais avec les pas de la veille. Un compteur qui redescend
 * signale un redémarrage : les pas déjà faits sont reportés.
 */
public object DailyStepsCounter {
    public fun localDay(nowMillis: Long, zone: ZoneId): String = Instant.ofEpochMilli(nowMillis).atZone(zone).toLocalDate().toString()

    public fun read(previous: StepsBaseline?, viewerId: String, counter: Long, nowMillis: Long, zone: ZoneId): DailyStepsReading {
        val day = localDay(nowMillis, zone)
        val held = previous?.takeIf { it.viewerId == viewerId && it.day == day }
        val baseline = when {
            held == null -> StepsBaseline(viewerId, day, counter, carried = 0, lastCounter = counter)
            counter < held.lastCounter -> StepsBaseline(viewerId, day, 0L, carried = stepsOf(held, held.lastCounter), lastCounter = counter)
            else -> held.copy(lastCounter = counter)
        }
        return DailyStepsReading(day, stepsOf(baseline, counter), baseline)
    }

    private fun stepsOf(baseline: StepsBaseline, counter: Long): Int =
        (baseline.carried + (counter - baseline.counterAtStart)).coerceIn(0L, DailyActivityContract.MAX_STEPS.toLong()).toInt()
}

/** Le dernier rapport tenu pour dit : son jour, sa valeur arrondie, et quand il est parti. */
public data class StepsSent(val day: String, val roundedSteps: Int, val sentAtMillis: Long)

/** L'issue d'un envoi : pris, lâché (jamais pris : mauvais jour), à retenter (réseau, `ACTIVITY_BUSY`), accord manquant. */
public enum class DailyStepsSendOutcome {
    ACCEPTED,
    DROPPED,
    RETRY,
    CONSENT_REQUIRED,
    ;

    public companion object {
        public fun of(refusal: DailyActivityRefusal?): DailyStepsSendOutcome = when (refusal) {
            DailyActivityRefusal.WRONG_DAY -> DROPPED
            DailyActivityRefusal.CONSENT_REQUIRED -> CONSENT_REQUIRED
            else -> RETRY
        }
    }
}

/**
 * QUAND MON TÉLÉPHONE RAPPORTE SES PAS (#18750) — la décision PURE, sans horloge ni système :
 * - rien hors session, au second plan, sans accord COURANT, sans capteur ni autorisation ([mayReport]) ;
 * - la valeur part ARRONDIE à la centaine inférieure (la passerelle n'en garde pas plus), sans distance (inconnue sur
 *   Android sans Health Connect), avec le jour local et le fuseau ;
 * - le même jour, rien ne part tant que la valeur arrondie ne change pas, et jamais plus d'une fois par
 *   [MIN_INTERVAL_MS] ; un nouveau jour part aussitôt.
 */
public object DailyStepsReportPolicy {
    public const val MIN_INTERVAL_MS: Long = 15L * 60_000L

    public fun rounded(steps: Int): Int = steps / DailyActivityContract.STEPS_GRANULARITY * DailyActivityContract.STEPS_GRANULARITY

    public fun mayReport(signedIn: Boolean, foreground: Boolean, consentCurrent: Boolean?, sensorAvailable: Boolean, permissionGranted: Boolean): Boolean =
        signedIn && foreground && consentCurrent == true && sensorAvailable && permissionGranted

    public fun next(reading: DailyStepsReading, lastSent: StepsSent?, nowMillis: Long, zone: ZoneId): DailyActivityReportBody? {
        val steps = rounded(reading.steps)
        if (lastSent != null && lastSent.day == reading.day) {
            if (lastSent.roundedSteps == steps) return null
            if (nowMillis - lastSent.sentAtMillis < MIN_INTERVAL_MS) return null
        }
        return DailyActivityReportBody(day = reading.day, steps = steps, distanceMeters = null, timezone = zone.id)
    }

    /** Le registre après un envoi : pris OU lâché est tenu pour dit ; à retenter ou sans accord, rien ne change. */
    public fun afterSend(previous: StepsSent?, report: DailyActivityReportBody, outcome: DailyStepsSendOutcome, nowMillis: Long): StepsSent? =
        when (outcome) {
            DailyStepsSendOutcome.ACCEPTED, DailyStepsSendOutcome.DROPPED -> StepsSent(report.day, report.steps, nowMillis)
            DailyStepsSendOutcome.RETRY, DailyStepsSendOutcome.CONSENT_REQUIRED -> previous
        }
}

/**
 * QUAND DEMANDER `ACTIVITY_RECOGNITION` (Android 10+, API 29) pour le podomètre : à l'ACTIVATION de l'accord, et seulement
 * si l'appareil a un compteur de pas — jamais au démarrage. Avant Android 10, la permission n'existe pas.
 */
public object DailyStepsPermissionRule {
    public const val MIN_SDK_FOR_PERMISSION: Int = 29

    public fun shouldRequest(sdkInt: Int, granted: Boolean, sensorAvailable: Boolean, activatingConsent: Boolean): Boolean =
        sdkInt >= MIN_SDK_FOR_PERMISSION && !granted && sensorAvailable && activatingConsent
}
