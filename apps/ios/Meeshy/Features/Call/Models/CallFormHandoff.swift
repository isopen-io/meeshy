import Combine

/// #24303 — le relais d'une forme à l'écran d'appel : décroché en tirant la bannière, la carte reste à sa
/// place (fenêtre comprise) jusqu'à ce que l'écran d'appel se soit dessiné sur son cadre. Sans lui, le
/// temps de monter l'écran d'appel laissait voir la liste nue. #24322 — la vignette rouverte relaie de même,
/// et seule la forme qui relaie (`holder`) reste à sa place.
enum CallFormHolder: Equatable, Sendable {
    case banner
    case vignette
}

@MainActor
final class CallFormHandoff: ObservableObject {
    nonisolated deinit {}
    static let shared = CallFormHandoff()

    @Published private(set) var isHandingOff = false
    @Published private(set) var holder: CallFormHolder?

    func begin(from holder: CallFormHolder) {
        self.holder = holder
        isHandingOff = true
    }

    func end() {
        guard isHandingOff else { return }
        holder = nil
        isHandingOff = false
    }
}
