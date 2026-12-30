import Foundation
import os

/// **Un chargement système dont la part reçue se dit** (#26814).
///
/// Un média resté sur iCloud se télécharge au moment du choix, et `loadTransferable` à rappel est la seule de ses
/// formes qui remette un `Progress`. Ce type le suit : la part ne recule jamais, ne se dit qu'au pour cent près, et se
/// tait quand le système ne mesure rien (0) ou a fini (1) — l'hôte garde alors l'anneau qu'il montrait.
///
/// Annulé, il arrête le système et rend la main AUSSITÔT ; un résultat arrivé ensuite est remis à `discardLate`.
public nonisolated enum PickedMediaTransfer {

    public static func run<Value: Sendable>(
        onReceived: @escaping @Sendable (Double) -> Void,
        discardLate: @escaping @Sendable (Value) -> Void = { _ in },
        start: (@escaping @Sendable (Result<Value?, any Error>) -> Void) -> Progress
    ) async throws -> Value? {
        let ledger = PickedMediaTransferLedger<Value>(onReceived: onReceived, discardLate: discardLate)
        return try await withTaskCancellationHandler {
            try await withCheckedThrowingContinuation { continuation in
                guard ledger.begin(continuation) else { return }
                ledger.follow(start { ledger.settle($0) })
            }
        } onCancel: {
            ledger.cancel()
        }
    }
}

/// Ce que le rappel du système, l'annulation et la mesure se partagent, chacun sur son fil.
private nonisolated final class PickedMediaTransferLedger<Value: Sendable>: Sendable {
    private nonisolated struct State {
        var continuation: CheckedContinuation<Value?, any Error>?
        var isOver = false
        var lastPercent = 0
        var progress: Progress?
        var observation: NSKeyValueObservation?

        /// Celui qui attend encore, une seule fois.
        mutating func finish() -> CheckedContinuation<Value?, any Error>? {
            defer { self = State(isOver: true) }
            return continuation
        }
    }

    private let state = OSAllocatedUnfairLock(uncheckedState: State())
    private let onReceived: @Sendable (Double) -> Void
    private let discardLate: @Sendable (Value) -> Void

    init(onReceived: @escaping @Sendable (Double) -> Void, discardLate: @escaping @Sendable (Value) -> Void) {
        self.onReceived = onReceived
        self.discardLate = discardLate
    }

    /// Faux quand la tâche était déjà annulée : rien ne démarre.
    func begin(_ continuation: CheckedContinuation<Value?, any Error>) -> Bool {
        let accepted = state.withLock { state in
            guard !state.isOver else { return false }
            state.continuation = continuation
            return true
        }
        if !accepted { continuation.resume(throwing: CancellationError()) }
        return accepted
    }

    func follow(_ progress: Progress) {
        let watch = progress.observe(\.fractionCompleted, options: [.initial, .new]) { [weak self] progress, _ in
            self?.received(progress.fractionCompleted)
        }
        let stillLoading = state.withLockUnchecked { state in
            guard !state.isOver else { return false }
            state.progress = progress
            state.observation = watch
            return true
        }
        guard !stillLoading else { return }
        watch.invalidate()
        progress.cancel()
    }

    func settle(_ result: Result<Value?, any Error>) {
        let (waiting, watch) = state.withLockUnchecked { state in
            let watch = state.observation
            return (state.finish(), watch)
        }
        watch?.invalidate()
        if let waiting { return waiting.resume(with: result) }
        if case .success(let late?) = result { discardLate(late) }
    }

    func cancel() {
        let (waiting, watch, progress) = state.withLockUnchecked { state in
            let (watch, progress) = (state.observation, state.progress)
            return (state.finish(), watch, progress)
        }
        watch?.invalidate()
        waiting?.resume(throwing: CancellationError())
        progress?.cancel()
    }

    private func received(_ fraction: Double) {
        let percent = Int(fraction * 100)
        let isNews = state.withLock { state in
            guard !state.isOver, percent > state.lastPercent, percent < 100 else { return false }
            state.lastPercent = percent
            return true
        }
        if isNews { onReceived(fraction) }
    }
}
