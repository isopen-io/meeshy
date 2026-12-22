package me.meeshy.sdk.model.call

/** How a media incident is worded for the network journal — port of iOS `CallMediaFaultFeed.reason(stage:error:)` (#8698). */
object CallMediaFault {
    const val REASON_LIMIT = 120

    /** `stage: description`, or the stage alone when the media stack gave no words; bounded to [REASON_LIMIT]. */
    fun reason(stage: String, description: String?): String {
        val said = description?.trim().orEmpty()
        return (if (said.isEmpty()) stage else "$stage: $said").take(REASON_LIMIT)
    }
}
