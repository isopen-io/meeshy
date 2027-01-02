import QuartzCore

/// Ce que l'horloge d'édition retient d'un tick à l'autre : la dernière
/// réalimentation du verre et la dernière interaction détectée.
struct StoryCanvasEditClockMemory {

    var lastBackdropTimestamp: CFTimeInterval = 0

    /// Timestamp (`CACurrentMediaTime()` domain — same as `CADisplayLink
    /// .timestamp`) of the last detected user interaction on this canvas:
    /// a gesture beginning (`gestureRecognizerShouldBegin`), an inline text
    /// keystroke (`textViewDidChange`), a timeline-preview scrub/play
    /// (`setTimelinePreview`/`setTimelinePreviewPlaying`), or a genuine
    /// model mutation reaching `slide.didSet` while editing. Re-seeded to
    /// "now" whenever `editDisplayLink` is (re)armed
    /// (`startEditDisplayLinkIfNeeded`) so a freshly opened/reattached
    /// composer always gets a full grace window before it can idle down.
    /// Feeds `EditClockThrottle.regime(...)` from `driveEditClock(now:)`.
    var lastInteractionAt: CFTimeInterval = 0
}
