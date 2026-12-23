package me.meeshy.sdk.model

/**
 * Selectable duration for a timed live-location share — port of iOS
 * `LiveLocationDuration` (`LocationModels.swift`): 8 min, 15 min, 30 min, 1 h, 4 h, 8 h (#26177).
 *
 * iOS carries a hard-coded French `displayText`; the Android render defers the label
 * to a localised string resource (EN/FR/ES/PT) app-side, so the enum stays a pure,
 * i18n-agnostic value — just the minute magnitude and the derived deadline offset.
 */
enum class LiveLocationDuration(val minutes: Int) {
    EIGHT_MINUTES(8),
    FIFTEEN_MINUTES(15),
    THIRTY_MINUTES(30),
    ONE_HOUR(60),
    FOUR_HOURS(240),
    EIGHT_HOURS(480);

    /** The share window expressed in milliseconds — the offset added to the start clock. */
    val durationMillis: Long get() = minutes * 60_000L

    companion object {
        /** The picker's initial selection : 15 minutes. */
        val DEFAULT: LiveLocationDuration = FIFTEEN_MINUTES

        /**
         * Resolves the enum case for a raw minute count (e.g. a `durationMinutes` field
         * carried on a `LiveLocationStartedEvent`), or `null` when the window is no longer offered —
         * an older client still shares for 120 minutes : read its deadline, never this list.
         */
        fun fromMinutes(minutes: Int): LiveLocationDuration? =
            entries.firstOrNull { it.minutes == minutes }
    }
}
