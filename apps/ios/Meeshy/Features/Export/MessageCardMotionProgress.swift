import SwiftUI
import UIKit
import MeeshySDK
import MeeshyUI

/// La progression d'une carte animée — écrite depuis l'encodeur, lue par le plateau.
final class MessageCardMotionProgress: ObservableObject {
    @Published private(set) var value: Double?
    /// Le bouton qui a lancé l'animation : seul lui porte l'avancement.
    @Published private(set) var destination: MessageCardExportSheet.Destination?
    private(set) var run = 0

    /// Commence un export : son avancement n'écrit plus rien dès qu'il est fini, annulé ou remplacé.
    func begin(for destination: MessageCardExportSheet.Destination) -> @Sendable (Double) -> Void {
        run += 1
        value = 0
        self.destination = destination
        let started = run
        let motion = self
        return { fraction in
            Task { @MainActor in motion.advance(to: fraction, run: started) }
        }
    }

    func advance(to fraction: Double, run started: Int) {
        guard isRunning(started) else { return }
        value = fraction
    }

    func isRunning(_ started: Int) -> Bool { started == run && value != nil }

    func end() { value = nil }

    // iOS 26.1 : deinit synthétisée ISOLÉE (SE-0466) → double-free au démontage.
    // Garde : MainActorDeinitSourceGuardTests.
    nonisolated deinit {}
}
