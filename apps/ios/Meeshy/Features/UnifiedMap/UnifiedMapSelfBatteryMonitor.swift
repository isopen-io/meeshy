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

/// Le petit badge de batterie posé sur mon épingle : le symbole au niveau, et le pourcentage.
struct UnifiedMapSelfBatteryBadge: View, Equatable {
    let battery: UnifiedMapSelfBattery

    @Environment(\.locale) private var locale

    static func == (lhs: UnifiedMapSelfBatteryBadge, rhs: UnifiedMapSelfBatteryBadge) -> Bool {
        lhs.battery == rhs.battery
    }

    var body: some View {
        HStack(spacing: MeeshySpacing.xxs) {
            Image(systemName: battery.systemImage)
                .symbolRenderingMode(.palette)
                .foregroundStyle(tint, Color.white.opacity(0.9))
            Text(verbatim: battery.percent(locale: locale))
                .foregroundStyle(Color.white)
        }
        .font(.caption2.weight(.bold))
        .monospacedDigit()
        .padding(.horizontal, MeeshySpacing.xsPlus)
        .padding(.vertical, MeeshySpacing.xxs)
        .background(Capsule().fill(Color.black.opacity(0.62)))
        .fixedSize()
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(UnifiedMapSelfCopy.batteryLevel(battery.percent(locale: locale)))
        .accessibilityIdentifier("unifiedMap.self.pinBattery")
    }

    private var tint: Color {
        switch battery.tone {
        case .charging: return MeeshyColors.success
        case .critical: return MeeshyColors.error
        case .low: return MeeshyColors.warning
        case .normal: return Color.white
        }
    }
}
