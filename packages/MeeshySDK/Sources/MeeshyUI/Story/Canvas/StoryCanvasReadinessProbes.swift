import AVFoundation
import Foundation

/// Ce que le canvas ARME pour savoir quand les médias de la slide courante sont
/// à l'écran : observateurs KVO, tâches de failsafe et repère du placeholder.
/// Tout se désarme ensemble (`tearDown()`) à chaque changement de slide.
final class StoryCanvasReadinessProbes {

    /// Une deinit isolée au MainActor arrête xctest au démontage (Swift #85663).
    nonisolated deinit {}

    /// KVO token watching `backgroundLayer.contentLayer.contents` while an
    /// image background is loading. Held until the real bytes land or the
    /// background is replaced. `NSKeyValueObservation` invalidates on deinit
    /// so there is no manual `invalidate()` requirement on dealloc.
    var imageContentsObserver: NSKeyValueObservation?

    /// KVO token watching `avPlayer.currentItem.status` while a video
    /// background is preparing. Released when the player reaches
    /// `.readyToPlay` or the background is replaced.
    var videoStatusObserver: NSKeyValueObservation?

    /// KVO token watching the background `AVPlayerLayer.isReadyForDisplay`
    /// (première frame réellement décodée ET composée à l'écran). C'est CE
    /// signal — pas la simple présence disque du fichier — qui gate la progress
    /// bar, pour qu'elle n'avance jamais sur le flou ThumbHash pendant le
    /// spinup du decoder. Libéré dans `teardownReadinessObservers`.
    var videoFirstFrameObserver: NSKeyValueObservation?

    /// Tâche de sondage utilisée pour la branche cache-miss de
    /// `scheduleContentReadyEvaluation(.video)` : quand `backgroundLayer
    /// .configure` lance une `Task` async pour télécharger l'URL distante,
    /// `avPlayer` n'existe pas encore au moment de l'évaluation et il faut
    /// attendre son apparition pour brancher l'observer status. Annulée à
    /// chaque changement de slide et dans `teardownReadinessObservers`.
    var pendingVideoReadinessTask: Task<Void, Never>?

    /// `CGImage` captured the moment the ThumbHash placeholder was assigned
    /// to `backgroundLayer.contentLayer.contents`. Used to distinguish
    /// "still showing the placeholder" from "real bitmap landed" — the
    /// `imageContentsObserver` only fires `onContentReady` once `contents`
    /// transitions to a `CGImage` that is not this reference.
    weak var thumbHashPlaceholderRef: AnyObject?

    /// KVO tokens watching foreground video readiness so `onContentReady`
    /// does not fire while a foreground clip is still a black rectangle (T6).
    var foregroundVideoStatusObservers: [NSKeyValueObservation] = []

    /// Failsafe timeout for the foreground-video readiness gate. The background
    /// already owns a 2 s failsafe (`pendingVideoReadinessTask`) so a stuck
    /// background can never freeze the slide — the foreground gate needs one
    /// too: a foreground clip whose `AVPlayerItem.status` hangs on
    /// `.unknown` (slow / stalled network, never reaching `.readyToPlay` NOR
    /// `.failed`) would hold `contentReadyFired` false forever → the looping
    /// background video would never be activated and the playhead would stay
    /// frozen. Armed once by `observePendingForegroundVideos`,
    /// cancelled in `teardownReadinessObservers`.
    var foregroundVideoReadinessFailsafe: Task<Void, Never>?

    /// Set by `foregroundVideoReadinessFailsafe` when the foreground gate has
    /// waited past its window. Lets `fireContentReadyIfNeeded()` proceed even
    /// though a foreground clip is still `.unknown` — the clip remains a
    /// timeline component that appears once its bytes land. Reset on every
    /// `scheduleContentReadyEvaluation` (new slide / rebuild).
    var foregroundReadinessTimedOut: Bool = false

    func tearDown() {
        imageContentsObserver?.invalidate()
        imageContentsObserver = nil
        videoStatusObserver?.invalidate()
        videoStatusObserver = nil
        videoFirstFrameObserver?.invalidate()
        videoFirstFrameObserver = nil
        pendingVideoReadinessTask?.cancel()
        pendingVideoReadinessTask = nil
        thumbHashPlaceholderRef = nil
        foregroundVideoStatusObservers.forEach { $0.invalidate() }
        foregroundVideoStatusObservers = []
        foregroundVideoReadinessFailsafe?.cancel()
        foregroundVideoReadinessFailsafe = nil
    }
}
