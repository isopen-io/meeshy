import MeeshySDK
import MeeshyUI
import SwiftUI

/// La position d'un essai du Kernel (#22777), prise au service de position de « Tu es où ? ». Un essai ne l'attend jamais
/// et ne demande jamais l'autorisation : seul l'interrupteur des réglages la demande.
@MainActor
struct KernelAlertPositionSource {
    /// Plus vieille, elle ne dit plus où est l'appareil.
    nonisolated static let freshness: TimeInterval = 300

    var reader: any LocationAskPositionReading = LocationAskPositionReader.shared

    var isRefused: Bool { reader.permission == .denied }

    /// Ce que l'essai emporte : rien sans consentement servi, rien si l'appareil ne la sait pas déjà.
    func position(for status: KernelStatus?) -> KernelAlertPosition? {
        guard status?.alertPosition == true, let known = reader.knownPosition(within: Self.freshness) else { return nil }
        return KernelAlertPosition(latitude: known.latitude, longitude: known.longitude, accuracy: known.accuracy)
    }

    /// Le pavé paraît : une mesure part à côté, pour que l'essai en trouve une récente.
    func prepare(for status: KernelStatus?) async {
        guard status?.alertPosition == true, reader.permission == .granted else { return }
        _ = await reader.readPosition()
    }

    /// L'interrupteur s'allume : l'autorisation se demande ici, et ici seulement.
    func authorize() async -> Bool {
        if reader.permission == .undetermined { _ = await reader.readPosition() }
        return reader.permission == .granted
    }
}

extension KernelVaultModel {
    /// `false` : la position est refusée par l'appareil, rien n'est parti.
    func setAlertPosition(_ enabled: Bool) async -> Bool {
        if enabled, await !alertPosition.authorize() { return false }
        do {
            try await service.setAlertPosition(enabled, session: try session())
            await refresh()
        } catch {
            handle(error)
        }
        return true
    }
}

/// « Position dans les alertes », éteinte par défaut. Une passerelle qui ne la sert pas : la section est absente.
struct KernelAlertPositionSection: View {
    @ObservedObject var model: KernelVaultModel
    /// Le choix en cours d'envoi.
    @State private var pending: Bool?
    @State private var refused = false

    var body: some View {
        if let served = model.status?.alertPosition {
            Section {
                Toggle(String(localized: "kernel.settings.alertPosition", defaultValue: "Position dans les alertes"),
                       isOn: Binding(get: { pending ?? served }, set: { choose($0) }))
                    .disabled(pending != nil)
                    .accessibilityIdentifier("kernel.settings.alertPosition")
            } footer: {
                VStack(alignment: .leading, spacing: MeeshySpacing.xs) {
                    if refused || (served && model.alertPosition.isRefused) {
                        Text(String(localized: "feed.nearby.empty.denied.title", defaultValue: "Position non autorisée"))
                            .foregroundStyle(MeeshyColors.error)
                    }
                    Text(String(localized: "kernel.settings.alertPosition.footer", defaultValue: "Précise au mètre, elle reste dans tes courriels d'alerte."))
                }
            }
        }
    }

    private func choose(_ enabled: Bool) {
        refused = false
        pending = enabled
        Task {
            refused = await !model.setAlertPosition(enabled)
            pending = nil
        }
    }
}
