import Foundation
import os

/// Suit la copie d'UNE pièce (#26812) : la part déjà faite, remontée à l'écran,
/// et l'ordre d'arrêter, lu entre deux tranches.
///
/// Deux temps font une pièce : l'app hôte remet le fichier (téléchargé d'iCloud,
/// exporté), puis l'extension le copie. Chacun compte pour moitié.
///
/// La part voyage par paliers : une copie de 500 Mo passe huit mille tranches,
/// l'anneau n'a pas besoin de huit mille rendus.
nonisolated final class ShareCopyTrace: Sendable {
    static let steps = 25

    private nonisolated struct State {
        var step = 0
        var isAbandoned = false
    }

    private let state = OSAllocatedUnfairLock(initialState: State())
    private let onProgress: @Sendable (Double) -> Void

    init(onProgress: @escaping @Sendable (Double) -> Void) {
        self.onProgress = onProgress
    }

    /// La part du fichier que l'app hôte a déjà remise.
    func received(_ fraction: Double) { report(fraction / 2) }

    /// La part du fichier déjà copiée.
    func copied(_ fraction: Double) { report(0.5 + fraction / 2) }

    var isAbandoned: Bool { state.withLock { $0.isAbandoned } }

    /// La pièce est retirée, ou la feuille se ferme : la copie s'arrête à la
    /// prochaine tranche.
    func abandon() { state.withLock { $0.isAbandoned = true } }

    private func report(_ fraction: Double) {
        guard fraction.isFinite else { return }
        let step = Int(min(max(fraction, 0), 1) * Double(Self.steps))
        let advances = state.withLock { state in
            guard step > state.step, !state.isAbandoned else { return false }
            state.step = step
            return true
        }
        if advances { onProgress(Double(step) / Double(Self.steps)) }
    }
}
