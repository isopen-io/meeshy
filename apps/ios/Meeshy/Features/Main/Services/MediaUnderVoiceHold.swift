import AVFoundation
import Foundation
import UIKit
import Combine
import MeeshyUI
import MeeshySDK
import os

/// **Ce qu'un vocal recouvre se fige pendant qu'il parle, puis reprend** (#24148).
///
/// Le vocal d'un commentaire s'écoute PAR-DESSUS le post, le réel ou la story
/// qu'il commente. Il les met en pause comme le fait la voix d'un talkie
/// (`MeeshyListeningPause` : `PlaybackInterruption` pour les lecteurs à
/// timeline, une interruption Meeshy pour les autres), et les rend à sa fin —
/// ceux que l'utilisateur a mis en pause entre-temps restent en pause.
@MainActor
final class MediaUnderVoiceHold {
    private let listening: MeeshyListeningProviding
    private(set) var isHolding = false
    /// L'interruption émise par `begin()` revient au coordinateur par les
    /// événements de la session ; elle se reconnaît à son rang, une par début.
    private var pendingEchoes = 0

    nonisolated deinit {}

    init(listening: MeeshyListeningProviding = MeeshyListeningPause()) {
        self.listening = listening
    }

    func begin() {
        guard !isHolding else { return }
        isHolding = true
        pendingEchoes += 1
        listening.pauseListening()
    }

    func end() {
        guard isHolding else { return }
        isHolding = false
        listening.resumeListening()
    }

    func absorbsEcho(of event: MediaSessionCoordinator.Event) -> Bool {
        guard event == .interruptionBegan, pendingEchoes > 0 else { return false }
        pendingEchoes -= 1
        return true
    }
}
