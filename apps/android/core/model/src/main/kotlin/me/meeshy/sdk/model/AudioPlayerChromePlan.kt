package me.meeshy.sdk.model

/**
 * Render posture of the audio player — an OPAQUE parameter: the UI renders whatever
 * posture it is handed, it NEVER decides which posture applies to which row. That
 * decision ("ordinary row vs. elected focal row") lives app-side (SDK purity — same
 * rule as the transcription-language seed). Port of iOS `AudioPlayerChrome`
 * (`packages/MeeshySDK/Sources/MeeshyUI/Media/AudioPlayerView.swift`).
 */
public enum class AudioPlayerChrome {
    /** Historical rich card: background + border, chips, karaoke block. Every existing call site's default. */
    Card,

    /** Bare strip: play + waveform + duration, a truncated italic "…" flat transcription — nothing else. */
    FlatMinimal,

    /** Enriched bare strip: + speed, progress percentage, full transcription, folded when it is long. */
    FlatFocused,
}

/**
 * Pure PLAN of the render posture — decides WHO appears, never how. Extracted as a
 * testable value type (same pattern as iOS `AudioPlayerChromePlan`, and the
 * `BubbleRenderKind` precedent here). A pure function of the [AudioPlayerChrome];
 * the Compose chrome that paints these decisions is the coverage-exempt app-side glue.
 */
public data class AudioPlayerChromePlan(
    val showsCardBackground: Boolean,
    val showsRightChips: Boolean,
    val showsLanguageStrip: Boolean,
    val showsTranscribeCta: Boolean,
    val rendersFlatTranscription: Boolean,
    /** `null` = whole transcription (elected posture and card). */
    val flatTranscriptionLineLimit: Int?,
    /**
     * The flat transcription FOLLOWS playback (interactive karaoke segments, synchronized
     * highlighting) rather than a static text. Full posture only — the minimal posture keeps
     * its truncated quote (a karaoke cut to 2 lines would have nothing to highlight past the cut).
     */
    val flatTranscriptionFollowsPlayback: Boolean = false,
) {
    /**
     * Une transcription longue se replie et se déplie sur place (#26780), en carte comme en rangée plate. La citation de la
     * tenue minimale, bornée en lignes, n'a rien à déplier.
     */
    val foldsTranscription: Boolean get() = !rendersFlatTranscription || flatTranscriptionFollowsPlayback

    public companion object {
        /** Resolves the pure plan for a render [chrome] posture — faithful port of iOS `plan(for:)`. */
        public fun plan(chrome: AudioPlayerChrome): AudioPlayerChromePlan = when (chrome) {
            AudioPlayerChrome.Card -> AudioPlayerChromePlan(
                showsCardBackground = true,
                showsRightChips = true,
                showsLanguageStrip = true,
                showsTranscribeCta = true,
                rendersFlatTranscription = false,
                flatTranscriptionLineLimit = null,
            )

            AudioPlayerChrome.FlatMinimal -> AudioPlayerChromePlan(
                showsCardBackground = false,
                showsRightChips = false,
                showsLanguageStrip = false,
                showsTranscribeCta = false,
                rendersFlatTranscription = true,
                flatTranscriptionLineLimit = 2,
            )

            AudioPlayerChrome.FlatFocused -> AudioPlayerChromePlan(
                showsCardBackground = false,
                showsRightChips = true,
                showsLanguageStrip = true,
                showsTranscribeCta = true,
                rendersFlatTranscription = true,
                flatTranscriptionLineLimit = null,
                flatTranscriptionFollowsPlayback = true,
            )
        }
    }
}

/**
 * **Quelle posture pour quelle rangée** — la décision côté application que [AudioPlayerChrome] laisse ouverte (iOS
 * `FocalAudioBlock.flatChrome`) : la ligne focale élue prend la bande enrichie, toute autre garde la carte riche.
 */
public object AudioPlayerChromeElection {
    public fun of(isElectedFocalRow: Boolean): AudioPlayerChrome =
        if (isElectedFocalRow) AudioPlayerChrome.FlatFocused else AudioPlayerChrome.Card
}
