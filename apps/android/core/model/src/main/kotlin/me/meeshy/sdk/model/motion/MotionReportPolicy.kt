package me.meeshy.sdk.model.motion

/** Ce que l'appareil lit : un mode, depuis quand, et si la lecture est assez sûre pour partir. */
public data class MotionReading(val mode: MotionMode, val sinceMillis: Long, val confident: Boolean)

/** Le dernier rapport tenu pour dit : son mode, son début, et quand il est parti (le rappel se compte de là). */
public data class MotionSent(val mode: MotionMode, val sinceMillis: Long, val sentAtMillis: Long)

/** Un rapport à envoyer : `POST /me/device/motion { mode, since }`. */
public data class MotionReport(val mode: MotionMode, val sinceMillis: Long) {
    public fun body(): MotionReportBody = MotionReportBody.of(mode, sinceMillis)
}

/** L'issue d'un envoi : pris, à retenter plus tard (réseau, `MOTION_BUSY`), ou lâché (la passerelle ne le prendra jamais). */
public enum class MotionSendOutcome { ACCEPTED, RETRY, DROPPED }

/**
 * QUAND MON TÉLÉPHONE RAPPORTE SON MODE (#18742) — la décision PURE, sans horloge ni système :
 * - rien hors session, ni partage global coupé ou pas encore connu ([mayReport]) ;
 * - rien sur une lecture peu sûre ;
 * - un mode DIFFÉRENT du dernier dit part aussitôt, avec son début ;
 * - le MÊME mode ne repart qu'au rappel ([reminderMillis]) — 20 min en mouvement (la passerelle l'oublie à 30), 4 h
 *   immobile (à 6) — avec le début déjà dit ;
 * - le début est ramené dans la fenêtre que la passerelle accepte (ni futur, ni plus de 24 h).
 */
public object MotionReportPolicy {
    private const val MINUTE_MS = 60_000L
    public const val MOVING_REMINDER_MS: Long = 20L * MINUTE_MS
    public const val STATIONARY_REMINDER_MS: Long = 4L * 60L * MINUTE_MS

    /** `MOTION_CONFIG.maxReportAgeMinutes` (1 440), moins une marge d'horloge. */
    public const val MAX_REPORT_AGE_MS: Long = (24L * 60L - 5L) * MINUTE_MS

    public fun mayReport(signedIn: Boolean, sharingEnabled: Boolean?): Boolean = signedIn && sharingEnabled == true

    public fun reminderMillis(mode: MotionMode): Long =
        if (mode == MotionMode.STATIONARY) STATIONARY_REMINDER_MS else MOVING_REMINDER_MS

    public fun next(reading: MotionReading?, lastSent: MotionSent?, nowMillis: Long): MotionReport? {
        if (reading == null || !reading.confident) return null
        if (lastSent == null || lastSent.mode != reading.mode) return MotionReport(reading.mode, clamp(reading.sinceMillis, nowMillis))
        if (nowMillis - lastSent.sentAtMillis < reminderMillis(lastSent.mode)) return null
        return MotionReport(lastSent.mode, clamp(lastSent.sinceMillis, nowMillis))
    }

    public fun nextReminderAt(lastSent: MotionSent?): Long? = lastSent?.let { it.sentAtMillis + reminderMillis(it.mode) }

    /** Le registre après un envoi : un rapport pris OU lâché est tenu pour dit ; un rapport à retenter laisse tout tel quel. */
    public fun afterSend(previous: MotionSent?, report: MotionReport, outcome: MotionSendOutcome, nowMillis: Long): MotionSent? =
        when (outcome) {
            MotionSendOutcome.RETRY -> previous
            MotionSendOutcome.ACCEPTED, MotionSendOutcome.DROPPED -> MotionSent(report.mode, report.sinceMillis, nowMillis)
        }

    private fun clamp(sinceMillis: Long, nowMillis: Long): Long = sinceMillis.coerceIn(nowMillis - MAX_REPORT_AGE_MS, nowMillis)
}

/**
 * La lecture d'Activity Recognition (Play Services, `ActivityTransition`) en mode du contrat. Les constantes sont celles de
 * `com.google.android.gms.location.DetectedActivity` / `ActivityTransition`, recopiées pour que la règle se prouve sur
 * une JVM nue. `IN_VEHICLE` → voiture, `ON_BICYCLE` → vélo, `WALKING` / `RUNNING` / `ON_FOOT` → à pied, `STILL` →
 * immobile ; `TILTING` et `UNKNOWN` ne disent rien. Android ne distingue pas le transport en commun : `transit` ne part
 * jamais d'un Android. L'API de transitions ne livre qu'un changement CONFIRMÉ : une entrée est sûre, une sortie ne dit
 * aucun mode.
 */
public object ActivityRecognitionMapping {
    public const val IN_VEHICLE: Int = 0
    public const val ON_BICYCLE: Int = 1
    public const val ON_FOOT: Int = 2
    public const val STILL: Int = 3
    public const val UNKNOWN: Int = 4
    public const val TILTING: Int = 5
    public const val WALKING: Int = 7
    public const val RUNNING: Int = 8

    public const val TRANSITION_ENTER: Int = 0
    public const val TRANSITION_EXIT: Int = 1

    /** Les activités que l'API de transitions accepte de suivre (`ON_FOOT` n'en fait pas partie). */
    public val TRACKED: List<Int> = listOf(IN_VEHICLE, ON_BICYCLE, WALKING, RUNNING, STILL)

    public fun modeOf(activityType: Int): MotionMode? = when (activityType) {
        IN_VEHICLE -> MotionMode.AUTOMOTIVE
        ON_BICYCLE -> MotionMode.CYCLING
        WALKING, RUNNING, ON_FOOT -> MotionMode.WALKING
        STILL -> MotionMode.STATIONARY
        else -> null
    }

    public fun readingOf(activityType: Int, transitionType: Int, sinceMillis: Long): MotionReading? {
        if (transitionType != TRANSITION_ENTER) return null
        val mode = modeOf(activityType) ?: return null
        return MotionReading(mode, sinceMillis, confident = true)
    }
}

/**
 * QUAND DEMANDER `ACTIVITY_RECOGNITION` (Android 10+, API 29) : au moment où j'ouvre le partage à quelqu'un, partage global
 * allumé, et seulement si l'appareil sait lire le mode — jamais au démarrage. Avant Android 10, la permission n'existe pas.
 */
public object MotionPermissionRule {
    public const val MIN_SDK_FOR_PERMISSION: Int = 29

    public fun shouldRequest(sdkInt: Int, granted: Boolean, readerAvailable: Boolean, sharingEnabled: Boolean, openingForSomeone: Boolean): Boolean =
        sdkInt >= MIN_SDK_FOR_PERMISSION && !granted && readerAvailable && sharingEnabled && openingForSomeone

    /** MOI dit que l'autorisation manque (refusée, ou retirée dans les réglages du système) et offre de la donner (#21147). */
    public fun showsMissing(sdkInt: Int, granted: Boolean, readerAvailable: Boolean, sharingEnabled: Boolean): Boolean =
        sdkInt >= MIN_SDK_FOR_PERMISSION && !granted && readerAvailable && sharingEnabled
}
