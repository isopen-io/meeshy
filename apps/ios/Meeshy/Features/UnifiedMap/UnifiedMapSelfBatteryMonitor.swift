import Combine
import SwiftUI
import MeeshySDK
import MeeshyUI

/// Le niveau de MA batterie tant que la carte est ouverte (#22199) : lu sur l'appareil, puis suivi à chaque changement.
/// Il n'éteint jamais la surveillance de l'appareil, que le relevé émetteur (`BatteryReporter`) partage.
@MainActor
final class UnifiedMapSelfBatteryMonitor: ObservableObject {
    @Published private(set) var battery: UnifiedMapSelfBattery?

    private let device: BatteryDeviceReading
    private var following: Task<Void, Never>?

    nonisolated deinit {}

    init(device: BatteryDeviceReading = UIDeviceBatteryReader.shared) {
        self.device = device
    }

    func start() {
        device.enableMonitoring()
        refresh()
        guard following == nil else { return }
        let changes = device.changes
        following = Task { [weak self] in
            for await _ in changes.values {
                self?.refresh()
            }
        }
    }

    func stop() {
        following?.cancel()
        following = nil
    }

    private func refresh() {
        let next = UnifiedMapSelfBattery.make(device.currentReading())
        guard next != battery else { return }
        battery = next
    }
}
