package me.meeshy.sdk.model.motion

/** Une transition livrée par Activity Recognition, datée par l'horloge de démarrage (`elapsedRealtimeNanos`). */
public data class ActivityTransitionSample(val activityType: Int, val transitionType: Int, val elapsedRealtimeNanos: Long)

/** Une transition à suivre : l'activité et le sens (entrée ou sortie). */
public data class ActivityTransitionSpec(val activityType: Int, val transitionType: Int)

/**
 * Le pont PUR entre l'API de transitions de Play Services et le contrat (#21147). La demande ne suit que les ENTRÉES des
 * activités de [ActivityRecognitionMapping.TRACKED] (une sortie ne dit aucun mode) ; une livraison se traduit en lectures,
 * dans l'ordre, datées à l'heure murale depuis l'horloge de démarrage — jamais dans le futur.
 */
public object ActivityTransitionReadings {
    public fun requested(): List<ActivityTransitionSpec> =
        ActivityRecognitionMapping.TRACKED.map { ActivityTransitionSpec(it, ActivityRecognitionMapping.TRANSITION_ENTER) }

    public fun of(samples: List<ActivityTransitionSample>, nowElapsedNanos: Long, nowMillis: Long): List<MotionReading> =
        samples.mapNotNull { sample ->
            ActivityRecognitionMapping.readingOf(
                activityType = sample.activityType,
                transitionType = sample.transitionType,
                sinceMillis = wallClockOf(sample.elapsedRealtimeNanos, nowElapsedNanos, nowMillis),
            )
        }

    private fun wallClockOf(eventNanos: Long, nowNanos: Long, nowMillis: Long): Long =
        nowMillis - (nowNanos - eventNanos).coerceAtLeast(0L) / NANOS_PER_MILLI

    private const val NANOS_PER_MILLI = 1_000_000L
}
