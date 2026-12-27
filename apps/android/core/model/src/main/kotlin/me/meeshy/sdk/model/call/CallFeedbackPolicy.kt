package me.meeshy.sdk.model.call

/**
 * La règle de la note d'après-appel, pure : jumelle de iOS `CallFeedbackPolicy`
 * (`apps/ios/Meeshy/Features/Call/Services/CallFeedbackPolicy.swift`). Un appel qui a
 * vraiment eu lieu (au moins 10 s, raccroché ou perdu), un sur cinq au hasard, toujours
 * celui qui a souffert (reprise, lien dégradé, connexion perdue), et au plus une demande
 * par jour glissant. Le hasard et l'horloge sont des paramètres : aucune lecture cachée.
 */
object CallFeedbackPolicy {
    const val SAMPLE_RATE: Double = 0.2
    const val MINIMUM_DURATION_SECONDS: Long = 10L
    const val COOLDOWN_MS: Long = 24L * 60L * 60L * 1000L

    /** À partir de cette note, l'envoi part d'un toucher, sans motifs. */
    const val GOOD_RATING: Int = 4

    /** Sans geste, la carte se ferme d'elle-même et n'envoie rien. */
    const val IDLE_TIMEOUT_MS: Long = 20_000L

    /** [random] est un tirage dans `[0, 1)`. */
    fun shouldAsk(durationSeconds: Long, reason: CallEndReason, troubled: Boolean, random: Double): Boolean {
        if (durationSeconds < MINIMUM_DURATION_SECONDS) return false
        return when (reason) {
            CallEndReason.ConnectionLost -> true
            CallEndReason.Local, CallEndReason.Remote -> troubled || random < SAMPLE_RATE
            CallEndReason.Rejected, CallEndReason.Missed, CallEndReason.ContinuedElsewhere,
            is CallEndReason.Failed,
            -> false
        }
    }

    /** Une demande est permise sans trace, ou 24 h après la précédente (une date future se tient pour absente). */
    fun cooldownAllows(lastPromptAtMs: Long?, nowMs: Long): Boolean {
        if (lastPromptAtMs == null || lastPromptAtMs > nowMs) return true
        return nowMs - lastPromptAtMs >= COOLDOWN_MS
    }

    /** Les motifs offerts : la vidéo n'est proposée qu'à un appel vidéo. */
    fun issues(isVideo: Boolean): List<CallFeedbackIssue> =
        if (isVideo) {
            listOf(
                CallFeedbackIssue.AUDIO_QUALITY,
                CallFeedbackIssue.VIDEO_QUALITY,
                CallFeedbackIssue.ECHO,
                CallFeedbackIssue.DROPPED,
                CallFeedbackIssue.SYNC,
                CallFeedbackIssue.OTHER,
            )
        } else {
            listOf(
                CallFeedbackIssue.AUDIO_QUALITY,
                CallFeedbackIssue.ECHO,
                CallFeedbackIssue.DROPPED,
                CallFeedbackIssue.OTHER,
            )
        }

    /** Une bonne note ne porte jamais de motifs. */
    fun feedback(callId: String, rating: Int, issues: List<CallFeedbackIssue>): CallQualityFeedback? =
        CallQualityFeedback.of(callId, rating, if (rating >= GOOD_RATING) emptyList() else issues)
}
