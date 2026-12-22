package me.meeshy.sdk.model.call

/** How a media incident is worded for the network journal — port of iOS `CallMediaFaultFeed.reason(stage:error:)` (#8698). */
object CallMediaFault {
    const val REASON_LIMIT = 120

    /** `stage: description`, or the stage alone when the media stack gave no words; bounded to [REASON_LIMIT]. */
    fun reason(stage: String, description: String?): String {
        val said = description?.trim().orEmpty()
        return (if (said.isEmpty()) stage else "$stage: $said").take(REASON_LIMIT)
    }

    /**
     * What a camera that would not start says, where iOS reads `error.localizedDescription`. `null` for the phantom camera
     * of an emulator: iOS's simulator never fails its local media, so there is nothing to journal.
     */
    fun description(fallback: CallVideoFallback): String? = when (fallback) {
        CallVideoFallback.Emulator -> null
        CallVideoFallback.CameraPermissionDenied -> "camera permission denied"
        CallVideoFallback.NoCamera -> "no camera available"
        CallVideoFallback.DeviceTooHot -> "device too hot"
        CallVideoFallback.CameraLost -> "camera lost"
    }
}
