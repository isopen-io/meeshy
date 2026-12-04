import SwiftUI
import Combine
import AVKit
import AVFoundation
import MeeshySDK
import MeeshyUI

// MARK: - OrientationManager
//
// Moved from MeeshySDK when its legacy fullscreen player was deleted (Phase 5).
// Used by AppDelegate to honour orientation-lock requests from fullscreen video.

/// **L'écran ne tourne que pour une vidéo en plein écran.**
///
/// Le masque est une fonction de ce que le moteur partagé déclare
/// (`holdsFullscreenVideo`) : aucune surface ne lève ni ne repose le verrou
/// elle-même, donc aucune ne peut oublier de le rendre.
nonisolated enum OrientationLockRule {
    static func mask(fullscreenVideoHeld: Bool) -> UIInterfaceOrientationMask {
        fullscreenVideoHeld ? .allButUpsideDown : .portrait
    }

    /// Le verrou se repose après la page, pas pendant le glissement qui mène
    /// d'une vidéo à une image : la rotation ne coupe pas un geste en cours.
    static let relockDelay: Duration = .milliseconds(450)
}

@MainActor
final class OrientationManager: ObservableObject {
    // iOS 26.1 : deinit synthétisée ISOLÉE (SE-0466, isolation MainActor par
    // défaut) → double-free `pointer being freed was not allocated` (abrt)
    // au démontage hors d'une tâche (test XCTest synchrone, vue démontée).
    // Garde : MainActorDeinitSourceGuardTests / MeeshyUIDeinitSourceGuardTests.
    nonisolated deinit {}
    static let shared = OrientationManager()

    @Published var orientationLock: UIInterfaceOrientationMask = .portrait

    private var holdSubscription: AnyCancellable?
    private var relockTask: Task<Void, Never>?

    private init() {
        holdSubscription = SharedAVPlayerManager.shared.$holdsFullscreenVideo
            .removeDuplicates()
            .sink { [weak self] held in self?.fullscreenVideoChanged(held: held) }
    }

    private func fullscreenVideoChanged(held: Bool) {
        relockTask?.cancel()
        relockTask = nil
        let mask = OrientationLockRule.mask(fullscreenVideoHeld: held)
        guard !held else { return apply(mask) }
        relockTask = Task { [weak self] in
            guard await cancellableSleep(for: OrientationLockRule.relockDelay) else { return }
            self?.apply(mask)
        }
    }

    private func apply(_ mask: UIInterfaceOrientationMask) {
        guard orientationLock != mask else { return }
        orientationLock = mask
        // Le masque est celui de l'app entière : chaque fenêtre visible le relit,
        // par la seule marche des scènes du dépôt (`DeviceLayout`).
        DeviceLayout.allVisibleWindows.forEach { window in
            var controller = window.rootViewController
            while let current = controller {
                current.setNeedsUpdateOfSupportedInterfaceOrientations()
                controller = current.presentedViewController
            }
        }
    }
}

// MARK: - FullscreenAVPlayerLayerView
//
// Moved from MeeshySDK when its legacy fullscreen player was deleted (Phase 5).
// Used by ConversationMediaGalleryView for the shared AVPlayer layer.

struct FullscreenAVPlayerLayerView: UIViewRepresentable {
    let player: AVPlayer
    let gravity: AVLayerVideoGravity
    /// La galerie est un plein écran : elle ouvre un PiP en sortie d'app
    /// (`PipPresentationLaw`, #11041, e), sauf si l'hôte le refuse.
    var configurePip: Bool = true

    private var enablesPip: Bool {
        PipPresentationLaw.mayConfigurePip(presentation: .fullscreen, requestsPip: configurePip)
    }
    /// Première frame COMPOSÉE (`AVPlayerLayer.isReadyForDisplay`, KVO) — le
    /// signal sur lequel la galerie retire son poster net. Jamais
    /// `currentItem` (`tasks/lessons.md` § 24) ; défaut `nil`, call sites intacts.
    var onReadyForDisplay: (() -> Void)? = nil

    func makeUIView(context: Context) -> FullscreenPlayerUIView {
        let view = FullscreenPlayerUIView()
        view.playerLayer.videoGravity = gravity
        view.playerLayer.player = player
        view.onReadyForDisplay = onReadyForDisplay
        view.armReadinessObserver()
        let policy = ProtectedPlaybackPolicy.of(isCaptureShielded: context.environment.isCaptureShielded)
        policy.apply(to: player)
        if enablesPip, policy.allowsPictureInPicture {
            SharedAVPlayerManager.shared.configurePip(playerLayer: view.playerLayer)
        }
        return view
    }

    func updateUIView(_ uiView: FullscreenPlayerUIView, context: Context) {
        uiView.onReadyForDisplay = onReadyForDisplay
        uiView.updatePlayer(player)
        uiView.updateGravity(gravity)
        // #9574 — une vidéo protégée ne sort ni par AirPlay, ni par la
        // recopie d'écran, ni par une fenêtre PiP.
        let policy = ProtectedPlaybackPolicy.of(isCaptureShielded: context.environment.isCaptureShielded)
        policy.apply(to: player)
        if enablesPip, policy.allowsPictureInPicture {
            SharedAVPlayerManager.shared.configurePip(playerLayer: uiView.playerLayer)
        }
    }

    final class FullscreenPlayerUIView: UIView {
    // iOS 26.1 : deinit synthétisée ISOLÉE (SE-0466, isolation MainActor par
    // défaut) → double-free `pointer being freed was not allocated` (abrt)
    // au démontage hors d'une tâche (test XCTest synchrone, vue démontée).
    // Garde : MainActorDeinitSourceGuardTests / MeeshyUIDeinitSourceGuardTests.
    nonisolated deinit {}
        let playerLayer = AVPlayerLayer()
        var onReadyForDisplay: (() -> Void)?
        private var readinessObserver: NSKeyValueObservation?

        override init(frame: CGRect) {
            super.init(frame: frame)
            layer.addSublayer(playerLayer)
        }

        @available(*, unavailable)
        required init?(coder: NSCoder) { fatalError() }

        override func layoutSubviews() {
            super.layoutSubviews()
            playerLayer.frame = bounds
        }

        func updatePlayer(_ player: AVPlayer) {
            guard playerLayer.player !== player else { return }
            playerLayer.player = player
            armReadinessObserver()
        }

        /// `.initial` relit la valeur à l'enregistrement ; le rappel arrive sur
        /// le fil d'AVFoundation → sauté sur le main actor.
        func armReadinessObserver() {
            readinessObserver = playerLayer.observe(\.isReadyForDisplay, options: [.new, .initial]) { [weak self] layer, _ in
                guard layer.isReadyForDisplay else { return }
                Task { @MainActor in self?.onReadyForDisplay?() }
            }
        }

        func updateGravity(_ gravity: AVLayerVideoGravity) {
            guard playerLayer.videoGravity != gravity else { return }
            playerLayer.videoGravity = gravity
        }
    }
}
