package me.meeshy.sdk.model.call

import kotlinx.serialization.Serializable

/**
 * Ce que le journal d'un appel retient d'une capture (#16665) et, depuis la directive du 2026-12-16 (#24130), des gestes
 * de l'appel — miroir de `CALL_CAPTURE_EVENT_KINDS` (`packages/shared/types/call-capture.ts`, qui fait foi) et d'iOS
 * `CallTranscriptCaptureKind`. Toute sorte nomme son auteur, sauf une borne de l'enregistrement consenti de l'appel.
 */
enum class CallCaptureKind(val wire: String) {
    SCREENSHOT("screenshot"),
    RECORDING("recording"),
    CALL_RECORDING_STARTED("call-recording-started"),
    CALL_RECORDING_STOPPED("call-recording-stopped"),
    RECORDING_STOPPED("recording-stopped"),
    SCREEN_SHARE_STARTED("screen-share-started"),
    SCREEN_SHARE_STOPPED("screen-share-stopped"),
    AUDIO_OFF("audio-off"),
    AUDIO_ON("audio-on"),
    VIDEO_OFF("video-off"),
    VIDEO_ON("video-on"),
    ;

    /** La ligne dit qui : tout geste et toute capture d'écran, jamais une borne de l'enregistrement de l'appel. */
    val namesCapturer: Boolean get() = this != CALL_RECORDING_STARTED && this != CALL_RECORDING_STOPPED

    /**
     * Seules une capture d'écran et un enregistrement d'écran lèvent l'alerte rouge (la puce, [CallScreenCaptureLedger]) :
     * un micro, une caméra ou un partage qui bascule n'est qu'une ligne du journal (iOS `raisesCaptureAlert`).
     */
    val raisesCaptureAlert: Boolean get() = this == SCREENSHOT || this == RECORDING

    companion object {
        /** Une sorte inconnue (passerelle plus récente) ne se devine pas : `null`, la ligne n'est pas montrée. */
        fun fromWire(raw: String?): CallCaptureKind? = entries.firstOrNull { it.wire == raw }

        /** L'alerte d'une passerelle antérieure ne porte pas de sorte : elle parle d'un enregistrement d'écran. */
        fun ofAlert(raw: String?): CallCaptureKind = if (raw == SCREENSHOT.wire) SCREENSHOT else RECORDING
    }
}

/**
 * Une capture gardée par le journal persisté (`captures` de `GET /calls/{callId}/transcript`),
 * à côté des `segments`. [at] est l'instant ISO ; [offsetMs] le décalage depuis le début de l'appel.
 */
@Serializable
data class PersistedTranscriptCapture(
    val id: String,
    val participantId: String = "",
    val userId: String? = null,
    val displayName: String? = null,
    val kind: String,
    val offsetMs: Long = 0,
    val at: String? = null,
)
