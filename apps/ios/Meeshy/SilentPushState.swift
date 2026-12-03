import UIKit

// MARK: - Silent Push State

/// Tiny actor that makes sure `completionHandler(.newData)` is called
/// exactly once and that `endBackgroundTask` always fires, whether the
/// OS expiration handler or the happy path finishes first.
@MainActor
final class SilentPushState {
    // iOS 26.1 : deinit synthétisée ISOLÉE (SE-0466, isolation MainActor par
    // défaut) → double-free `pointer being freed was not allocated` (abrt)
    // au démontage hors d'une tâche (test XCTest synchrone, vue démontée).
    // Garde : MainActorDeinitSourceGuardTests / MeeshyUIDeinitSourceGuardTests.
    nonisolated deinit {}
    private var completionHandler: ((UIBackgroundFetchResult) -> Void)?
    private var taskId: UIBackgroundTaskIdentifier = .invalid
    private var didFinish = false

    init(completionHandler: @escaping (UIBackgroundFetchResult) -> Void) {
        self.completionHandler = completionHandler
    }

    func attach(taskId: UIBackgroundTaskIdentifier) {
        if didFinish {
            UIApplication.shared.endBackgroundTask(taskId)
            return
        }
        self.taskId = taskId
    }

    func finish() {
        guard !didFinish else { return }
        didFinish = true
        completionHandler?(.newData)
        completionHandler = nil
        endTask()
    }

    func expire() {
        guard !didFinish else { return }
        didFinish = true
        completionHandler?(.failed)
        completionHandler = nil
        endTask()
    }

    private func endTask() {
        guard taskId != .invalid else { return }
        let id = taskId
        taskId = .invalid
        UIApplication.shared.endBackgroundTask(id)
    }
}
